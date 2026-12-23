#!/usr/bin/env node
"use strict";

const fs = require("fs");
const path = require("path");
const vm = require("vm");
const assert = require("assert");

const SRC_DIR = path.join(__dirname, "..", "gemini-deepseek-hybrid", "src");

function loadSandbox(cfg, store, fetchHandler, extra) {
    const ctx = Object.assign({
        localConfig: { getItem: (k) => (k in cfg ? cfg[k] : null) },
        localStorage: {
            getItem: (k) => (k in store ? store[k] : null),
            setItem: (k, v) => { store[k] = String(v); },
            removeItem: (k) => { delete store[k]; }
        },
        localDatabase: { count: () => 0, list: () => [], get: () => null, upsertAll: () => 0, clear: () => true },
        localBook: {
            getInfo: () => ({ id: "book_test", lastReadChapterIndex: 10 }),
            getNames: () => ({}),
            getQtNames: () => ({}),
            getQtVietPhrases: () => ({})
        },
        Qt: {
            translate: () => ({ translateText: "Lâm Ngự học trưởng... ta thích ngươi!\nHọc muội thẹn thùng nhìn hắn." })
        },
        Response: {
            success: (d) => ({ ok: true, data: d }),
            error: (e) => ({ ok: false, error: e })
        },
        fetch: fetchHandler || (() => { throw new Error("Unexpected fetch"); }),
        load: (f) => vm.runInContext(fs.readFileSync(path.join(SRC_DIR, f), "utf8"), ctx),
        console
    }, extra || {});
    vm.createContext(ctx);
    return ctx;
}

const tests = [];
function test(name, fn) { tests.push({ name, fn }); }

// 1. Static ES5/Rhino compatibility scan
test("1. Static ES5/Rhino syntax scan across all src/*.js", () => {
    const files = fs.readdirSync(SRC_DIR).filter((f) => f.endsWith(".js")).sort();
    assert.ok(files.length >= 15, "Expected >= 15 JS files");
    const forbidden = [
        { name: "let/const", re: /(?:^|[\s;{(])(?:let|const)\s+[A-Za-z_$]/m },
        { name: "optional chaining ?.", re: /\?\.[A-Za-z_$\[(]/ },
        { name: "nullish coalescing ??", re: /\?\?/ },
        { name: "async/await", re: /\b(?:async\s+function|await\s+)/ },
        { name: ".includes(", re: /\.includes\s*\(/ },
        { name: ".startsWith/.endsWith", re: /\.(?:startsWith|endsWith|replaceAll|padStart)\s*\(/ }
    ];
    for (const f of files) {
        const raw = fs.readFileSync(path.join(SRC_DIR, f), "utf8");
        const stripped = raw
            .replace(/\/\*[\s\S]*?\*\//g, "")
            .replace(/\/\/[^\n]*/g, "")
            .replace(/"(?:\\.|[^"\\])*"/g, '""')
            .replace(/'(?:\\.|[^'\\])*'/g, "''");
        for (const rule of forbidden) {
            assert.strictEqual(rule.re.test(stripped), false, `${f} contains forbidden ES6+ syntax: ${rule.name}`);
        }
    }
    return `${files.length} JS files clean ES5/Rhino`;
});

// 2. Circuit Breaker modelOverload
test("2. Circuit Breaker skips overloaded heavy model on next chapter", () => {
    let now = 1700000000000;
    const RealDate = Date;
    function FakeDate(ms) { return new RealDate(ms === undefined ? now : ms); }
    FakeDate.now = () => now;
    const store = {};
    const called = [];
    const ctx = loadSandbox(
        { free_tier_model_cascade: "true", sequential_key_order: "true" },
        store,
        (url) => {
            const m = url.match(/\/models\/([^:]+):generateContent/)[1];
            called.push(m);
            if (m === "gemini-4-hydrogen") { now += 30000; return { ok: false, status: 504, text: () => "" }; }
            now += 5000;
            return { ok: true, status: 200, text: () => JSON.stringify({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: "OK" }] } }] }) };
        },
        { Date: FakeDate }
    );
    ctx.load("llm.js");
    const keys = Array.from({ length: 60 }, (_, i) => "AIza60_" + (i + 1));
    assert.strictEqual(ctx.llmRequest(keys, ctx.llmBuildBody("gemini-4-hydrogen", "s", "t", {}), 55000).error, "");
    assert.strictEqual(ctx.llmRequest(keys, ctx.llmBuildBody("gemini-4-hydrogen", "s", "t", {}), 55000).error, "");
    assert.strictEqual(ctx.llmRequest(keys, ctx.llmBuildBody("gemini-4-hydrogen", "s", "t", {}), 55000).error, "");
    assert.deepStrictEqual(called, ["gemini-4-hydrogen", "gemini-3.5-flash-lite", "gemini-4-hydrogen", "gemini-3.5-flash-lite", "gemini-3.8-flash"]);
    return called.join(" -> ");
});

// 3. Full 60-key sequential rotation past 35 RPD keys
test("3. Full 60-key rotation sweeps 35 RPD keys to Key #36", () => {
    const store = {};
    let tries = 0;
    const ctx = loadSandbox(
        { sequential_key_order: "true", free_tier_model_cascade: "true" },
        store,
        (url, opts) => {
            tries++;
            const n = parseInt(opts.headers["x-goog-api-key"].split("_")[1], 10);
            if (n <= 35) return { ok: false, status: 429, text: () => JSON.stringify({ error: { message: "GenerateRequestsPerDay" } }) };
            return { ok: true, status: 200, text: () => JSON.stringify({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: "OK 36" }] } }] }) };
        }
    );
    ctx.load("llm.js");
    const keys = Array.from({ length: 60 }, (_, i) => "AIza60_" + (i + 1));
    assert.strictEqual(ctx.llmRequest(keys, ctx.llmBuildBody("gemini-3.5-flash-lite", "s", "t", {}), 55000).error, "");
    assert.strictEqual(tries, 36);
    return "Swept 35 RPD -> Key #36 OK";
});

// 4. Master DeepSeek toggle OFF blocks DeepSeek calls
test("4. Master toggle enable_deepseek=false blocks DeepSeek completely", () => {
    let dsCalled = 0;
    const ctx = loadSandbox(
        { api_key_lines: "AIza1", deepseek_api_key_lines: "sk-1", enable_deepseek: "false", free_tier_model_cascade: "false" },
        {},
        (url) => {
            if (url.includes("gitapihub")) dsCalled++;
            return { ok: false, status: 503, text: () => "{}" };
        }
    );
    ctx.load("translate.js");
    const res = ctx.execute("测试", "zh-CN", "vi", "chapterContent", "gemini-3.5-flash-lite", "vo-han-luu");
    assert.strictEqual(res.ok, false);
    assert.strictEqual(dsCalled, 0);
    return "0 DeepSeek calls when OFF";
});

// 5. QT-Polish + Recency <hard_pronoun_lock> + TTS sanitizer + <qt_draft> unwrap
test("5. QT-Polish + Recency <hard_pronoun_lock> + TTS sanitizer", () => {
    let capturedSys = "";
    const ctx = loadSandbox(
        { api_key_lines: "AIza1", enable_deepseek: "false", qt_polish_mode: "true", qt_polish_include_raw: "false" },
        { gemini_story_state_v1_book_test: "Bối cảnh câu lạc bộ kịch nói." },
        (url, opts) => {
            capturedSys = JSON.parse(opts.body).systemInstruction.parts[0].text;
            return {
                ok: true,
                status: 200,
                text: () => JSON.stringify({
                    candidates: [{
                        finishReason: "STOP",
                        content: { parts: [{ text: "<qt_draft>【Thông báo】—hết!10 giây.Hắn nói: “Ngươi học 《Thái Cổ Thần Quyết》?”\n——————\nHết.</qt_draft>" }] }
                    }]
                })
            };
        }
    );
    ctx.load("translate.js");
    const res = ctx.execute("“林御学长……我喜欢你！”\n学妹害羞地看着他。", "zh-CN", "vi", "chapterContent", "gemini-3.5-flash-lite", "vo-han-luu");
    assert.strictEqual(res.ok, true);
    assert.ok(capturedSys.lastIndexOf("<hard_pronoun_lock>") > capturedSys.lastIndexOf("<story_state>"));
    assert.ok(res.data.includes("【Thông báo】 — hết! 10 giây. Hắn nói:"));
    assert.ok(res.data.includes("'Thái Cổ Thần Quyết'"));
    assert.ok(!res.data.includes("\n—\n"));
    return "QT-Polish + TTS clean";
});

// 6. Action guards: capture-context blocks when 3.3=OFF; reset-keys preserves cursor & logs
test("6. Action guards (capture-context 3.3 OFF, reset-keys preserves cursor/logs)", () => {
    const store1 = { gemini_story_state_v1_book_test: "Keep old state" };
    const ctx1 = loadSandbox({ use_context_bridge: "false", deepseek_api_key_lines: "sk-1" }, store1);
    ctx1.load("capture-context.js");
    assert.strictEqual(ctx1.execute().ok, false);
    assert.strictEqual(store1.gemini_story_state_v1_book_test, "Keep old state");

    const store2 = {
        gemini_ft_state_v2: JSON.stringify({ cursor: 27, authDead: { k1: 9999999999999 }, buckets: {} }),
        gemini_recent_errors_v1: JSON.stringify([{ at: 1, stage: "ERR", detail: "Keep" }])
    };
    const ctx2 = loadSandbox({}, store2);
    ctx2.load("reset-keys.js");
    assert.strictEqual(ctx2.execute().ok, true);
    assert.strictEqual(JSON.parse(store2.gemini_ft_state_v2).cursor, 27);
    assert.ok(store2.gemini_recent_errors_v1.includes("Keep"));
    return "All action guards OK";
});

// 7. v38: Gemini Flash-Lite handles story_state when 2.2=OFF, DeepSeek only rescues
test("7. v38: Gemini updates story_state when 2.2=OFF; DeepSeek rescues PROHIBITED_CONTENT", () => {
    const store = {};
    let dsCalls = 0;
    const gemModels = [];
    const longChapter = "第一章 测试内容。".repeat(30);
    const longVi = "Chương 1: Đây là đoạn văn bản đủ dài để kích hoạt bước cập nhật ngữ cảnh bằng Gemini Flash-Lite ở cuối chương, đảm bảo không tiêu tốn bất kỳ token nào của DeepSeek cho tác vụ định kỳ này khi mục 2.2 đang tắt. ".repeat(2);
    const ctx = loadSandbox(
        {
            api_key_lines: "AIza1",
            deepseek_api_key_lines: "sk-1",
            enable_deepseek: "true",
            deepseek_context_engine: "false",
            deepseek_rescue_fallback: "true",
            free_tier_model_cascade: "false"
        },
        store,
        (url, opts) => {
            if (url.includes("gitapihub")) {
                dsCalls++;
                return {
                    ok: true,
                    status: 200,
                    text: () => JSON.stringify({ choices: [{ finish_reason: "stop", message: { content: "Bản dịch cứu hộ DeepSeek thành công." } }] })
                };
            }
            const m = url.match(/\/models\/([^:]+):generateContent/)[1];
            gemModels.push(m);
            const body = JSON.parse(opts.body);
            if (body.generationConfig && body.generationConfig.responseMimeType === "application/json") {
                return {
                    ok: true,
                    status: 200,
                    text: () => JSON.stringify({
                        candidates: [{
                            finishReason: "STOP",
                            content: { parts: [{ text: JSON.stringify({ story_state: "[BỐI CẢNH] Đang ở phòng thử nghiệm. [XƯNG HÔ] ta - ngươi.", memory: [] }) }] }
                        }]
                    })
                };
            }
            if (gemModels.length === 1) {
                return {
                    ok: true,
                    status: 200,
                    text: () => JSON.stringify({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: longVi }] } }] })
                };
            }
            return {
                ok: true,
                status: 200,
                text: () => JSON.stringify({ candidates: [{ finishReason: "PROHIBITED_CONTENT" }] })
            };
        }
    );
    ctx.load("translate.js");
    const r1 = ctx.execute(longChapter, "zh-CN", "vi", "chapterContent", "gemini-3.8-flash", "vo-han-luu");
    assert.strictEqual(r1.ok, true);
    assert.strictEqual(dsCalls, 0);
    assert.deepStrictEqual(gemModels, ["gemini-3.8-flash", "gemini-helium"]);
    assert.ok(store.gemini_story_state_v1_book_test.includes("phòng thử nghiệm"));

    const r2 = ctx.execute("敏感测试", "zh-CN", "vi", "chapterContent", "gemini-3.8-flash", "vo-han-luu");
    assert.strictEqual(r2.ok, true);
    assert.strictEqual(dsCalls, 1);
    assert.ok(r2.data.includes("DeepSeek"));
    return "0 DS on normal chapter + 1 DS rescue OK";
});

// 8. v38: DeepSeek HTTP 402 auto-cooldown + reset-keys clears dsAuthDead
test("8. v38: DeepSeek HTTP 402 auto-cooldown skips repeat calls; reset-keys clears it", () => {
    const store = {};
    let dsFetchCount = 0;
    const ctx = loadSandbox(
        { api_key_lines: "AIza1", deepseek_api_key_lines: "sk-empty", enable_deepseek: "true" },
        store,
        (url) => {
            if (url.includes("gitapihub")) {
                dsFetchCount++;
                return { ok: false, status: 402, text: () => JSON.stringify({ error: { message: "Insufficient balance" } }) };
            }
            return { ok: false, status: 503, text: () => "{}" };
        }
    );
    ctx.load("llm.js");
    const r1 = ctx.llmDeepSeekRequest("sys", "usr", {}, 20000);
    assert.ok(r1.error.includes("402"));
    assert.strictEqual(dsFetchCount, 1);
    assert.strictEqual(ctx.llmHasDeepSeek(), false);

    const r2 = ctx.llmDeepSeekRequest("sys", "usr", {}, 20000);
    assert.strictEqual(dsFetchCount, 1);
    assert.ok(r2.error.includes("Không có DeepSeek"));

    ctx.load("reset-keys.js");
    assert.strictEqual(ctx.execute().ok, true);
    assert.strictEqual(ctx.llmHasDeepSeek(), true);
    return "HTTP 402 cooldown + reset-keys OK";
});

// 9. v38: repairRemainingChinese falls back to Gemini Flash-Lite when DeepSeek errors
test("9. v38: repairRemainingChinese falls back to Gemini Flash-Lite on DeepSeek 402", () => {
    const store = {};
    let dsCalled = 0;
    let gemCalled = 0;
    const ctx = loadSandbox(
        { api_key_lines: "AIza1", deepseek_api_key_lines: "sk-empty", enable_deepseek: "true", deepseek_context_engine: "true" },
        store,
        (url) => {
            if (url.includes("gitapihub")) {
                dsCalled++;
                return { ok: false, status: 402, text: () => JSON.stringify({ error: { message: "Insufficient balance" } }) };
            }
            gemCalled++;
            return {
                ok: true,
                status: 200,
                text: () => JSON.stringify({
                    candidates: [{
                        finishReason: "STOP",
                        content: { parts: [{ text: JSON.stringify({ items: [{ id: "0", translation: "Ngọc" }] }) }] }
                    }]
                })
            };
        }
    );
    ctx.load("translate.js");
    const fixed = ctx.repairRemainingChinese("gemini-3.8-flash", ["AIza1"], "Hoàng玉 đứng đó.", "vi", "", 4096, "book_test", 25000);
    assert.strictEqual(dsCalled, 1);
    assert.strictEqual(gemCalled, 1);
    assert.strictEqual(fixed, "Hoàng Ngọc đứng đó.");
    return "Repair fallback DS->Gemini OK";
});

// 10. v39: Sync learned names/terms to QuickTranslator dictionaries (addQtName / addQtVietPhrase)
test("10. v39: persistTranslationMemory syncs new names/terms to QT without overwriting", () => {
    const addedNames = [];
    const addedVp = [];
    const mockBook = {
        getInfo: () => ({ id: "book_test", lastReadChapterIndex: 1 }),
        getNames: () => ({}),
        getQtNames: () => ({ "林御": "Lâm Ngự cũ" }),
        getQtVietPhrases: () => ({ "副本": "phó bản cũ" }),
        addQtName: (w, t) => { addedNames.push([w, t]); },
        addQtVietPhrase: (w, t) => { addedVp.push([w, t]); }
    };
    const ctx = loadSandbox({ sync_memory_to_qt: "true", qt_sync_min_hits: "1", sync_term_to_qt: "true" }, {}, null, { localBook: mockBook });
    ctx.load("translate.js");
    const memCtx = { bookId: "book_test", chinese: true, to: "vi", existing: {} };
    const orig = "林御 và 黎念 đi vào 青山精神病院 cùng 副本 và 诡异道具.";
    ctx.persistTranslationMemory(memCtx, orig, [
        { source: "林御", target: "Lâm Ngự mới", kind: "character" },
        { source: "黎念", target: "Lê Niệm", kind: "character" },
        { source: "青山精神病院", target: "Bệnh viện tâm thần Thanh Sơn", kind: "place" },
        { source: "副本", target: "phó bản mới", kind: "term" },
        { source: "诡异道具", target: "đạo cụ quỷ dị", kind: "term" }
    ]);
    assert.deepStrictEqual(addedNames, [["黎念", "Lê Niệm"], ["青山精神病院", "Bệnh viện tâm thần Thanh Sơn"]]);
    assert.deepStrictEqual(addedVp, [["诡异道具", "đạo cụ quỷ dị"]]);

    const addedOff = [];
    const ctxOff = loadSandbox({ sync_memory_to_qt: "false" }, {}, null, {
        localBook: Object.assign({}, mockBook, {
            addQtName: (w, t) => addedOff.push(w),
            addQtVietPhrase: (w, t) => addedOff.push(w)
        })
    });
    ctxOff.load("translate.js");
    ctxOff.persistTranslationMemory({ bookId: "book_test", chinese: true, to: "vi", existing: {} }, orig, [
        { source: "黎念", target: "Lê Niệm", kind: "character" }
    ]);
    assert.strictEqual(addedOff.length, 0);
    return "QT dictionary sync + no-overwrite + toggle OFF OK";
});

// 11. v40: Echo-Guard catches short (~250 char) unedited QT echo
test("11. v40: Echo-Guard catches short (~250 char) unedited QT echo", () => {
    const qtDraft = "Lâm Ngự đẩy cửa bước vào đại sảnh mờ tối, nhìn quanh một vòng rồi chậm rãi đi tới trước bức tranh sơn dầu treo trên tường. Hắn nhíu mày quan sát thật lâu, trong lòng thầm cảnh giác, sau đó mới quay đầu nói với đồng đội phía sau rằng nơi này không đơn giản.";
    const polished = "Lâm Ngự đẩy cửa bước vào đại sảnh tối om. Hắn đảo mắt một vòng, rồi thong thả tiến đến trước bức tranh sơn dầu treo trên tường.";
    let calls = 0;
    const ctx = loadSandbox(
        { api_key_lines: "AIza1", enable_deepseek: "false", qt_polish_mode: "true", use_context_bridge: "false", free_tier_model_cascade: "false" },
        {},
        () => {
            calls++;
            const out = calls === 1 ? qtDraft : polished;
            return { ok: true, status: 200, text: () => JSON.stringify({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: out }] } }] }) };
        },
        { Qt: { translate: () => ({ translateText: qtDraft }) } }
    );
    ctx.load("translate.js");
    const res = ctx.execute("林御推开门走进昏暗的大厅。", "zh-CN", "vi", "chapterContent", "gemini-3.5-flash-lite", "vo-han-luu");
    assert.strictEqual(res.ok, true);
    assert.strictEqual(calls, 2);
    assert.strictEqual(res.data, polished);
    return "Short QT echo retried";
});

// 12. v40: QT sync waits for 2nd sighting and logs writes
test("12. v40: QT sync waits for 2nd sighting (qt_sync_min_hits=2) and logs writes", () => {
    const addedNames = [];
    const store = {};
    const mockBook = {
        getInfo: () => ({ id: "book_test", lastReadChapterIndex: 1 }),
        getNames: () => ({}),
        getQtNames: () => ({}),
        getQtVietPhrases: () => ({}),
        addQtName: (w, t) => { addedNames.push([w, t]); },
        addQtVietPhrase: () => {}
    };
    const ctx = loadSandbox({ sync_memory_to_qt: "true" }, store, null, { localBook: mockBook });
    ctx.load("translate.js");
    ctx.persistTranslationMemory({ bookId: "book_test", chinese: true, to: "vi", existing: {} }, "黎念出现了。", [
        { source: "黎念", target: "Lê Niệm", kind: "character" }
    ]);
    assert.strictEqual(addedNames.length, 0);
    assert.ok(store.gemini_qt_pending_v1_book_test.includes("黎念"));
    assert.strictEqual(ctx.qtPromotePendingTerms("book_test", "今天天气很好。"), 0);
    assert.strictEqual(addedNames.length, 0);
    assert.strictEqual(ctx.qtPromotePendingTerms("book_test", "黎念又来了。"), 1);
    assert.deepStrictEqual(addedNames, [["黎念", "Lê Niệm"]]);
    assert.ok(!store.gemini_qt_pending_v1_book_test.includes("黎念"));
    assert.ok(store.gemini_qt_synced_log_v1_book_test.includes("黎念=Lê Niệm"));
    return "Pending gate + promote + log OK";
});

// 13. v40: context_sync_interval=2 (default) -> story_state update on calls 1 and 3 only
test("13. v40: context_sync_interval=2 runs story_state update on chapters 1 and 3 only", () => {
    let gemCalls = 0;
    const ctx = loadSandbox(
        { api_key_lines: "AIza1", enable_deepseek: "false", deepseek_memory_interval: "0", free_tier_model_cascade: "false" },
        {},
        () => {
            gemCalls++;
            return {
                ok: true,
                status: 200,
                text: () => JSON.stringify({
                    candidates: [{
                        finishReason: "STOP",
                        content: { parts: [{ text: JSON.stringify({ story_state: "[BỐI CẢNH] Lâm Ngự đang ở đại sảnh nhà hát cổ. [XƯNG HÔ] ta - ngươi." }) }] }
                    }]
                })
            };
        }
    );
    ctx.load("llm.js");
    for (let i = 0; i < 3; i++) {
        ctx.llmDeepSeekSyncContextAndMemory("book_test", "原文", "Bản dịch chương thử nghiệm.", "tiếng Trung", "tiếng Việt", "", 20000, ["AIza1"]);
    }
    assert.strictEqual(gemCalls, 2);
    return "Interval 2 -> 2/3 calls";
});

// 14. v41: Anti-dilution QT filter (names-only default, >=3-char terms, skip Qt-known meanings)
test("14. v41: QT filter skips terms by default, skips 2-char & Qt-known terms when 4.2d=ON", () => {
    const addedNames = [];
    const addedVp = [];
    const mockBook = {
        getInfo: () => ({ id: "book_test", lastReadChapterIndex: 1 }),
        getNames: () => ({}),
        getQtNames: () => ({}),
        getQtVietPhrases: () => ({}),
        addQtName: (w, t) => { addedNames.push([w, t]); },
        addQtVietPhrase: (w, t) => { addedVp.push([w, t]); }
    };
    const mockQt = {
        translate: (src) => ({ translateText: src === "欺诈师之眼" ? "Mắt Kẻ Lừa Gạt" : "" })
    };
    const orig = "黎念 sử dụng 欺诈师之眼 và 太古神诀 với 玩家.";

    const ctx1 = loadSandbox({ sync_memory_to_qt: "true", qt_sync_min_hits: "1" }, {}, null, { localBook: mockBook, Qt: mockQt });
    ctx1.load("translate.js");
    ctx1.persistTranslationMemory({ bookId: "book_test", chinese: true, to: "vi", existing: {} }, orig, [
        { source: "黎念", target: "Lê Niệm", kind: "character" },
        { source: "太古神诀", target: "Thái Cổ Thần Quyết", kind: "term" },
        { source: "玩家", target: "người chơi", kind: "term" }
    ]);
    assert.deepStrictEqual(addedNames, [["黎念", "Lê Niệm"]]);
    assert.strictEqual(addedVp.length, 0);

    addedNames.length = 0;
    const ctx2 = loadSandbox({ sync_memory_to_qt: "true", qt_sync_min_hits: "1", sync_term_to_qt: "true" }, {}, null, { localBook: mockBook, Qt: mockQt });
    ctx2.load("translate.js");
    ctx2.persistTranslationMemory({ bookId: "book_test", chinese: true, to: "vi", existing: {} }, orig, [
        { source: "玩家", target: "người chơi", kind: "term" },
        { source: "欺诈师之眼", target: "Mắt Kẻ Lừa Gạt", kind: "term" },
        { source: "太古神诀", target: "Thái Cổ Thần Quyết", kind: "term" }
    ]);
    assert.deepStrictEqual(addedVp, [["太古神诀", "Thái Cổ Thần Quyết"]]);
    return "3-layer QT filter OK";
});

// 15. v42: Case-sensitive Names check (lowercase Han-Viet still synced) + backfill existing memory
test("15. v42: Names sync despite lowercase Han-Viet in Qt.translate + backfill existing memory", () => {
    const addedNames = [];
    const mockBook = {
        getInfo: () => ({ id: "book_test", lastReadChapterIndex: 1 }),
        getNames: () => ({}),
        getQtNames: () => ({}),
        getQtVietPhrases: () => ({}),
        addQtName: (w, t) => { addedNames.push([w, t]); },
        addQtVietPhrase: () => {}
    };
    const mockQt = {
        translate: (src) => {
            if (src === "沈冰淼") return { translateText: "thẩm băng miểu" }; // lowercase Han-Viet fallback -> must still add Name!
            if (src === "林御") return { translateText: "Lâm Ngự" };          // exact capitalized Name -> skip
            return { translateText: "" };
        }
    };
    const ctx = loadSandbox({ sync_memory_to_qt: "true", qt_sync_min_hits: "1" }, {}, null, { localBook: mockBook, Qt: mockQt });
    ctx.load("translate.js");
    const orig = "沈冰淼 và 林御 đang đứng ở cửa.";
    // Even though 沈冰淼 is already in context.existing (learned in v37-v38), it must backfill to QT Names!
    ctx.persistTranslationMemory({ bookId: "book_test", chinese: true, to: "vi", existing: { "沈冰淼": true } }, orig, [
        { source: "沈冰淼", target: "Thẩm Băng Miểu", kind: "character" },
        { source: "林御", target: "Lâm Ngự", kind: "character" }
    ]);
    assert.deepStrictEqual(addedNames, [["沈冰淼", "Thẩm Băng Miểu"]]);
    return "Case-sensitive Names + backfill OK";
});

// 16. v43: Repeated generic 429 (rpmStreak >= 2) escalates to RPD until Pacific midnight
test("16. v43: Repeated generic 429 escalates from RPM (62s) to RPD (midnight PT)", () => {
    let now = 1700000000000;
    const RealDate = Date;
    function FakeDate(ms) { return new RealDate(ms === undefined ? now : ms); }
    FakeDate.now = () => now;
    const store = {};
    const ctx = loadSandbox(
        { free_tier_model_cascade: "false", sequential_key_order: "true" },
        store,
        () => ({ ok: false, status: 429, text: () => JSON.stringify({ error: { message: "Resource has been exhausted (e.g. check quota)." } }) }),
        { Date: FakeDate }
    );
    ctx.load("llm.js");
    // 1st generic 429 -> rpm (62s)
    ctx.llmRequest(["AIza_only"], ctx.llmBuildBody("gemini-3.5-flash-lite", "s", "t", {}), 30000);
    let st = JSON.parse(store.gemini_ft_state_v2);
    let bKey = Object.keys(st.buckets)[0];
    assert.strictEqual(st.buckets[bKey].coolReason, "rpm");
    assert.strictEqual(st.buckets[bKey].rpmStreak, 1);

    // Advance 70s (past 62s RPM cooldown) -> 2nd generic 429 -> escalates to rpd!
    now += 70000;
    ctx.llmRequest(["AIza_only"], ctx.llmBuildBody("gemini-3.5-flash-lite", "s", "t", {}), 30000);
    st = JSON.parse(store.gemini_ft_state_v2);
    assert.strictEqual(st.buckets[bKey].coolReason, "rpd");
    assert.ok(st.buckets[bKey].coolUntil > now + 300000);
    return "RPM->RPD escalation OK";
});

// 17. v43: QT-Polish skips duplicating getQtNames/getQtVietPhrases in <glossary>
test("17. v43: QT-Polish skips duplicating QT dictionaries in glossary prompt", () => {
    const mockBook = {
        getInfo: () => ({ id: "book_test", lastReadChapterIndex: 1 }),
        getNames: () => ({ "林御": "Lâm Ngự" }),
        getQtNames: () => ({ "黎念": "Lê Niệm" }),
        getQtVietPhrases: () => ({ "副本": "phó bản" })
    };
    const ctxOn = loadSandbox({ qt_polish_mode: "true", use_translation_memory: "true" }, {}, null, { localBook: mockBook });
    ctxOn.load("translate.js");
    const memOn = ctxOn.loadTranslationMemory("林御 và 黎念 đi 副本.", "zh-CN", "vi", "chapterContent");
    assert.ok(memOn.prompt.includes("Lâm Ngự"));
    assert.ok(!memOn.prompt.includes("Lê Niệm"));
    assert.ok(!memOn.prompt.includes("phó bản"));

    const ctxOff = loadSandbox({ qt_polish_mode: "false", use_translation_memory: "true" }, {}, null, { localBook: mockBook });
    ctxOff.load("translate.js");
    const memOff = ctxOff.loadTranslationMemory("林御 và 黎念 đi 副本.", "zh-CN", "vi", "chapterContent");
    assert.ok(memOff.prompt.includes("Lê Niệm"));
    assert.ok(memOff.prompt.includes("phó bản"));
    return "QT-Polish prompt diet OK";
});

// 18. v44: Post-translation pronoun leak guard retries once when >= 3 forbidden pronouns leak
test("18. v44: Pronoun leak guard retries and replaces leaked translation", () => {
    let calls = 0;
    const leaked = "Tôi nhìn anh ấy rồi hỏi: “Cậu có thấy cô ấy không?”";
    const clean = "Ta nhìn hắn rồi hỏi: “Ngươi có thấy cô không?”";
    const ctx = loadSandbox(
        { api_key_lines: "AIza1", enable_deepseek: "false", use_context_bridge: "false", free_tier_model_cascade: "false" },
        {},
        () => {
            calls++;
            const out = calls === 1 ? leaked : clean;
            return { ok: true, status: 200, text: () => JSON.stringify({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: out }] } }] }) };
        }
    );
    ctx.load("translate.js");
    const res = ctx.execute("我看着他问：“你看到她了吗？”", "zh-CN", "vi", "chapterContent", "gemini-3.5-flash-lite", "vo-han-luu");
    assert.strictEqual(res.ok, true);
    assert.strictEqual(calls, 2);
    assert.strictEqual(res.data, clean);
    return "Pronoun leak 4 -> 0 fixed";
});

// 19. v44: Daily usage counter tracks per-model Gemini & DeepSeek and resets next PT day
test("19. v44: Daily usage counter tracks models and displays in status-check", () => {
    let now = 1700000000000;
    const RealDate = Date;
    function FakeDate(ms) { return new RealDate(ms === undefined ? now : ms); }
    FakeDate.now = () => now;
    const store = {};
    const ctx = loadSandbox({ api_key_lines: "AIza1", deepseek_api_key_lines: "sk-1", enable_deepseek: "true" }, store, null, { Date: FakeDate });
    ctx.load("status-check.js");
    ctx.llmRecordDailyUsage("gemini-3.5-flash-lite", true, now);
    ctx.llmRecordDailyUsage("gemini-3.5-flash-lite", true, now);
    ctx.llmRecordDailyUsage("gemini-3.5-flash-lite", false, now);
    ctx.llmRecordDailyUsage("deepseek", true, now);
    const st = ctx.execute();
    assert.strictEqual(st.ok, true);
    assert.ok(st.data.includes("Thống kê hôm nay"));
    assert.ok(st.data.includes("gemini-3.5-flash-lite: 2 OK/1 lỗi"));
    assert.ok(st.data.includes("DeepSeek: 1 OK"));

    // Next PT day resets counters
    now += 86400000;
    const nextDay = ctx.llmLoadDailyUsage(now);
    assert.strictEqual(Object.keys(nextDay.models).length, 0);
    assert.strictEqual(nextDay.deepseek.ok, 0);
    return "Daily stats + PT day reset OK";
});

// 20. v45: Pronoun leak guard ignores benign compounds (nhíu mày, chân mày, tôi luyện) + TTS bracket spacing
test("20. v45: Pronoun guard ignores benign compounds & sanitizeTranslationOutput spaces ]/”/】", () => {
    const ctx = loadSandbox({}, {});
    ctx.load("translate.js");
    assert.strictEqual(ctx.countForbiddenVietnamesePronouns("Hắn nhíu mày, đôi chân mày khẽ giật, mặt mày tái nhợt sau khi tôi luyện."), 0);
    assert.strictEqual(ctx.countForbiddenVietnamesePronouns("【Chúc mừng các bạn】"), 1);
    const cleaned = ctx.sanitizeTranslationOutput("“Đứng lại!”Hắn nói.【Thông báo】Ngươi thắng.[Hệ thống]Xong.", "", "vi");
    assert.ok(cleaned.includes("“Đứng lại!” Hắn nói."));
    assert.ok(cleaned.includes("【Thông báo】 Ngươi thắng."));
    assert.ok(cleaned.includes("[Hệ thống] Xong."));
    return "Benign compounds + ]/”/】 spacing OK";
});

// 21. v45: Memory learning does not deadlock when 3.3=OFF and keeps cadence with 2.2b=2
test("21. v45: Memory learning works with 3.3=OFF and keeps interval=3 cadence under 2.2b=2", () => {
    let memCalls = 0;
    const mkFetch = () => {
        memCalls++;
        return {
            ok: true,
            status: 200,
            text: () => JSON.stringify({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: JSON.stringify({ story_state: "[BỐI CẢNH] Ổn. [XƯNG HÔ] ta - ngươi.", memory: [] }) }] } }] })
        };
    };
    const ctx1 = loadSandbox(
        { api_key_lines: "AIza1", enable_deepseek: "false", use_context_bridge: "false", deepseek_memory_interval: "3", free_tier_model_cascade: "false" },
        {},
        mkFetch
    );
    ctx1.load("llm.js");
    for (let i = 0; i < 4; i++) {
        ctx1.llmDeepSeekSyncContextAndMemory("b1", "原文", "Bản dịch", "tiếng Trung", "tiếng Việt", "", 20000, ["AIza1"]);
    }
    assert.strictEqual(memCalls, 2); // fires on call 1 and 4

    let fullModes = 0;
    const ctx2 = loadSandbox(
        { api_key_lines: "AIza1", enable_deepseek: "false", use_context_bridge: "true", context_sync_interval: "2", deepseek_memory_interval: "3", free_tier_model_cascade: "false" },
        {},
        mkFetch
    );
    ctx2.load("llm.js");
    for (let i = 0; i < 4; i++) {
        const r = ctx2.llmDeepSeekSyncContextAndMemory("b2", "原文", "Bản dịch", "tiếng Trung", "tiếng Việt", "", 20000, ["AIza1"]);
        if (r.mode === "full") fullModes++;
    }
    assert.strictEqual(fullModes, 2); // fires on call 1 and 4 (cadence 3 preserved)
    return "No deadlock + cadence preserved OK";
});

// 22. v46: reset-defaults preserves API keys & llmReadGeminiKeys recovers legacy g1_ keys
test("22. v46: reset-defaults preserves API keys and recovers legacy g1_ keys", () => {
    const cfg = { api_key_lines: "AIza_keep_1", deepseek_api_key_lines: "sk_keep_1", g1_api_key_lines: "AIza_legacy" };
    const store = {};
    const ctx = loadSandbox(cfg, store, null, {
        localDatabase: { count: () => 0, list: () => [], get: () => null, upsertAll: () => 15, clear: () => true }
    });
    ctx.load("reset-defaults.js");
    const res = ctx.execute();
    assert.strictEqual(res.ok, true);
    assert.deepStrictEqual(Array.from(ctx.llmReadGeminiKeys()), ["AIza_keep_1"]);
    assert.deepStrictEqual(Array.from(ctx.llmReadDeepSeekKeys()), ["sk_keep_1"]);

    // Legacy recovery when direct key is absent but generation >= 1 has g1_api_key_lines
    const ctxLegacy = loadSandbox({ g1_api_key_lines: "AIza_legacy_1\nAIza_legacy_2" }, { translation_config_generation: "1" });
    ctxLegacy.load("prompts.js");
    ctxLegacy.load("llm.js");
    assert.deepStrictEqual(Array.from(ctxLegacy.llmReadGeminiKeys()), ["AIza_legacy_1", "AIza_legacy_2"]);
    return "API keys preserved + legacy recovery OK";
});

// 23. v46: analyze-memory respects qt_sync_min_hits=2 via shared pending queue
test("23. v46: analyze-memory queues 1-chapter entity and writes 2-chapter entity to QT", () => {
    const addedNames = [];
    const store = {};
    const mockBook = {
        getInfo: () => ({ id: "book_test", lastReadChapterIndex: 1 }),
        getNames: () => ({}),
        getQtNames: () => ({}),
        getQtVietPhrases: () => ({}),
        addQtName: (w, t) => { addedNames.push([w, t]); },
        addQtVietPhrase: () => {}
    };
    const ctx = loadSandbox({ sync_memory_to_qt: "true", qt_sync_min_hits: "2" }, store, null, { localBook: mockBook });
    ctx.load("analyze-memory.js");
    const memory = { "林御": { target: "Lâm Ngự", kind: "character", chapters: [1], aliases: [], relationships: [] } };
    ctx.analysisMergeEntities("book_test", memory, [
        { source: "林御", target: "Lâm Ngự", kind: "character" },
        { source: "黎念", target: "Lê Niệm", kind: "character" }
    ], "林御 và 黎念 nói chuyện.", 2, true, false, "vi");
    assert.deepStrictEqual(addedNames, [["林御", "Lâm Ngự"]]);
    assert.ok(store.gemini_qt_pending_v1_book_test.includes("黎念"));
    return "analyze-memory pending gate OK";
});

// 24. v46: Tiered 1-7 Han QT repair + *italic*/◇◆◇ strip + benign pronouns (bề tôi, mày kiếm, cậu ấm)
test("24. v46: Tiered offline QT repair + *italic*/◇◆◇ strip + benign pronouns", () => {
    let llmCalls = 0;
    const ctx = loadSandbox(
        { api_key_lines: "AIza1", enable_deepseek: "false", use_context_bridge: "false", free_tier_eco_mode: "true" },
        {},
        () => {
            llmCalls++;
            return {
                ok: true,
                status: 200,
                text: () => JSON.stringify({
                    candidates: [{
                        finishReason: "STOP",
                        content: { parts: [{ text: "*Hắn nhíu mày*, bề tôi và cậu ấm nhìn đôi mày kiếm của 黎念.\n◇◆◇\n......\nHắn nói: s*x và **." }] }
                    }]
                })
            };
        },
        { Qt: { translate: (s) => ({ translateText: s === "黎念" ? "Lê Niệm" : "" }) } }
    );
    ctx.load("translate.js");
    const res = ctx.execute("他皱眉看着黎念。", "zh-CN", "vi", "chapterContent", "gemini-3.5-flash-lite", "vo-han-luu");
    assert.strictEqual(res.ok, true);
    assert.strictEqual(llmCalls, 1); // 1-7 Han repaired offline without extra LLM call; 0 pronoun retry
    assert.ok(res.data.includes("Hắn nhíu mày, bề tôi và cậu ấm nhìn đôi mày kiếm của Lê Niệm."));
    assert.ok(!res.data.includes("◇◆◇"));
    assert.ok(res.data.includes("\n...\n"));
    assert.ok(res.data.includes("**"));
    return "Offline 1-7 Han repair + TTS clean + 0 false pronoun retry";
});

// 25. v46: Bigram Echo-Guard catches shifted QT echo + status-check warns on 0 keys
test("25. v46: Bigram Echo-Guard catches shifted draft & status-check 0-key warning", () => {
    const qtDraft = "Lâm Ngự đẩy cửa bước vào đại sảnh mờ tối, nhìn quanh một vòng rồi chậm rãi đi tới trước bức tranh sơn dầu treo trên tường. Hắn nhíu mày quan sát thật lâu, trong lòng thầm cảnh giác, sau đó mới quay đầu nói với đồng đội phía sau rằng nơi này không đơn giản.";
    const shiftedEcho = "Chương một: " + qtDraft;
    const polished = "Lâm Ngự mở cửa bước vào đại sảnh tối om. Hắn đảo mắt quan sát bức tranh sơn dầu treo trên tường.";
    let calls = 0;
    const ctx = loadSandbox(
        { api_key_lines: "AIza1", enable_deepseek: "false", qt_polish_mode: "true", use_context_bridge: "false", free_tier_model_cascade: "false" },
        {},
        () => {
            calls++;
            const out = calls === 1 ? shiftedEcho : polished;
            return { ok: true, status: 200, text: () => JSON.stringify({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: out }] } }] }) };
        },
        { Qt: { translate: () => ({ translateText: qtDraft }) } }
    );
    ctx.load("translate.js");
    const res = ctx.execute("林御推开门走进昏暗的大厅。", "zh-CN", "vi", "chapterContent", "gemini-3.5-flash-lite", "vo-han-luu");
    assert.strictEqual(res.ok, true);
    assert.strictEqual(calls, 2);
    assert.strictEqual(res.data, polished);

    const ctxZero = loadSandbox({}, {});
    ctxZero.load("status-check.js");
    const st = ctxZero.execute();
    assert.strictEqual(st.ok, true);
    assert.ok(st.data.includes("Chưa nhập Gemini API key"));
    assert.ok(!st.data.includes("0/0 key Gemini đều SẴN SÀNG"));
    return "Bigram Echo-Guard + 0-key warning OK";
});

test("26. v47: llmDeepSeekRequest respects deadlineMs and pronoun retry skips DeepSeek rescue", () => {
    const config = {
        api_key_lines: "gkey1",
        deepseek_api_key_lines: "dskey1",
        enable_deepseek: "true",
        deepseek_rescue_fallback: "true",
        use_context_bridge: "false",
        use_translation_memory: "false",
        qt_polish_mode: "false"
    };
    let dsCalls = 0;
    let gemCalls = 0;
    const ctx = loadSandbox(config, {}, (url) => {
        if (url.includes("gitapihub")) {
            dsCalls++;
            return { ok: true, status: 200, text: () => JSON.stringify({ choices: [{ message: { content: "Bản cứu hộ" }, finish_reason: "stop" }] }) };
        }
        gemCalls++;
        if (gemCalls === 1) {
            return { ok: true, status: 200, text: () => JSON.stringify({ candidates: [{ content: { parts: [{ text: "Tôi nói với cậu, anh ấy đã đi rồi." }] }, finishReason: "STOP" }] }) };
        }
        return { ok: false, status: 429, text: () => JSON.stringify({ error: { message: "Resource exhausted" } }), headers: { get: () => null } };
    });
    ctx.load("translate.js");
    const res = ctx.execute("我对你说，他已经走了。", "zh", "vi", "chapterContent", "gemini-3.5-flash-lite", "tu-nhien");
    assert.strictEqual(res.ok, true);
    assert.strictEqual(dsCalls, 0, "Pronoun retry must NOT call DeepSeek rescue");

    const now = Date.now();
    const expiredRes = ctx.llmDeepSeekRequest("sys", "user", { deadlineMs: now + 3000 }, 45000);
    assert.ok(expiredRes.error.includes("hết ngân sách"), "Expired deadlineMs should short-circuit DeepSeek");
    return "Deadline cap + 0 DS rescue on pronoun retry OK";
});

test("27. v47: 15-min TTL on rpmStreak prevents false RPD lock & limit_zero cascades after 3 hits", () => {
    const config = {
        api_key_lines: "k1\nk2\nk3\nk4\nk5",
        free_tier_model_cascade: "true"
    };
    let fakeNow = 1700000000000;
    const RealDate = Date;
    function FakeDate(ms) { return ms !== undefined ? new RealDate(ms) : new RealDate(fakeNow); }
    FakeDate.now = () => fakeNow;

    const modelCalls = {};
    const ctx = loadSandbox(config, {}, (url) => {
        const m = url.match(/models\/([^:]+):/);
        const model = m ? m[1] : "unknown";
        modelCalls[model] = (modelCalls[model] || 0) + 1;
        if (model === "gemini-3.5-flash-lite") {
            return { ok: false, status: 429, text: () => JSON.stringify({ error: { message: "Quota exceeded limit: 0" } }), headers: { get: () => null } };
        }
        return { ok: true, status: 200, text: () => JSON.stringify({ candidates: [{ content: { parts: [{ text: "OK" }] }, finishReason: "STOP" }] }) };
    }, { Date: FakeDate });
    ctx.load("llm.js");

    // 3 limit_zero hits on 3.5-flash-lite should cascade to 3.1-flash-lite instead of probing all 5 keys
    const r = ctx.llmRequest(["k1", "k2", "k3", "k4", "k5"], ctx.llmBuildBody("gemini-3.5-flash-lite", "s", "u", {}), 30000);
    assert.strictEqual(r.text, "OK");
    assert.strictEqual(modelCalls["gemini-3.5-flash-lite"], 3);
    assert.strictEqual(r.modelUsed, "gemini-3.1-flash-lite");

    // Verify 15-min TTL resets old rpmStreak
    const st = ctx.llmLoadState(fakeNow);
    st.buckets["test_b"] = { ts: [], lastAt: fakeNow - 20 * 60000, coolUntil: 0, coolReason: "", rpmStreak: 1, rpmStreakAt: fakeNow - 20 * 60000 };
    ctx.llmSaveState(st);
    const reloaded = ctx.llmLoadState(fakeNow);
    assert.strictEqual(reloaded.buckets["test_b"], undefined, "Stale rpmStreak > 15m should be pruned");
    return "limit_zero early cascade + 15m streak TTL OK";
});

test("28. v47: Background sync splits RPD to 3.1-flash-lite, uses MINIMAL thinking, and trims lite text to 3500 chars", () => {
    const config = {
        api_key_lines: "k1",
        enable_deepseek: "false",
        use_context_bridge: "true",
        context_sync_interval: "2",
        deepseek_memory_interval: "4"
    };
    const captured = [];
    const ctx = loadSandbox(config, {}, (url, opts) => {
        captured.push({ url, body: JSON.parse(opts.body) });
        return { ok: true, status: 200, text: () => JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ story_state: "Ngữ cảnh mới đủ dài hơn ba mươi ký tự để lưu." }) }] }, finishReason: "STOP" }] }) };
    });
    ctx.load("llm.js");
    const longText = "A".repeat(5000) + "B".repeat(5000);
    ctx.llmDeepSeekSyncContextAndMemory("b1", "原", longText, "Trung", "Việt", "", 20000, ["k1"], "gemini-3.5-flash-lite");
    const r2 = ctx.llmDeepSeekSyncContextAndMemory("b1", "原", longText, "Trung", "Việt", "", 20000, ["k1"], "gemini-3.5-flash-lite");
    assert.strictEqual(r2.mode, "skip");
    ctx.llmDeepSeekSyncContextAndMemory("b1", "原", longText, "Trung", "Việt", "", 20000, ["k1"], "gemini-3.5-flash-lite");
    const liteCall = captured[captured.length - 1];
    assert.ok(liteCall.url.includes("gemini-3.1-flash-lite"), "Should split RPD to 3.1-flash-lite");
    assert.strictEqual(liteCall.body.generationConfig.thinkingConfig.thinkingLevel, "MINIMAL");
    assert.ok(liteCall.body.contents[0].parts[0].text.length < 4000, "Lite payload should be <= 3500 chars + header");
    return "RPD split + MINIMAL thinking + 3500-char lite cap OK";
});

test("29. v47: Compact TOC prompt omits pronoun lock & memory prompt caps total chars without clobbering middle DB rows", () => {
    const config = {
        api_key_lines: "k1",
        translate_table_of_content: "true",
        use_translation_memory: "true"
    };
    let capturedSys = "";
    const ctx = loadSandbox(config, {}, (url, opts) => {
        const b = JSON.parse(opts.body);
        capturedSys = b.systemInstruction ? b.systemInstruction.parts[0].text : "";
        return { ok: true, status: 200, text: () => JSON.stringify({ candidates: [{ content: { parts: [{ text: "[L0] Chương 1: Khởi đầu" }] }, finishReason: "STOP" }] }) };
    });
    ctx.load("translate.js");
    const tocRes = ctx.execute("第一章 开始", "zh", "vi", "tableOfContent", "gemini-3.5-flash-lite", "tu-nhien");
    assert.strictEqual(tocRes.ok, true);
    assert.ok(!capturedSys.includes("<hard_pronoun_lock>"), "TOC should omit <hard_pronoun_lock>");
    assert.ok(capturedSys.length < 500, "TOC prompt should be compact (<500 chars)");

    const fakeCtx = { enabled: true, bookId: "b1", chinese: true, to: "vi", existing: {}, included: {}, lines: [], compactPairs: [], promptChars: 0, totalRows: 0 };
    for (let i = 0; i < 60; i++) {
        ctx.addMemoryLine(fakeCtx, "词" + i, "Từ " + i + " " + "x".repeat(120), "term", "", "词" + i);
    }
    const joined = fakeCtx.lines.join("\n");
    assert.ok(joined.length <= 3000, "Glossary lines must stay within MAX_MEMORY_PROMPT_CHARS (3000)");
    return "Compact TOC + 3000-char memory cap OK";
});

test("30. v47: qtPromotePendingTerms lazy-loads QT dicts & extended benignRe ignores cậu bé/mày mò/tôi rèn", () => {
    let qtDictCalls = 0;
    const ctx = loadSandbox({ sync_memory_to_qt: "true" }, {}, null, {
        localBook: {
            getInfo: () => ({ id: "b1" }),
            getQtNames: () => { qtDictCalls++; return {}; },
            getQtVietPhrases: () => { qtDictCalls++; return {}; },
            addQtName: () => {}
        }
    });
    ctx.load("translate.js");
    const promoted = ctx.qtPromotePendingTerms("b1", "林御看着这一切。");
    assert.strictEqual(promoted, 0);
    assert.strictEqual(qtDictCalls, 0, "Empty pending must not marshal QT dictionaries");

    const leaks = ctx.countForbiddenVietnamesePronouns("Cậu bé kia mày mò bên lò tôi rèn, vôi tôi còn nóng.");
    assert.strictEqual(leaks, 0, "Benign compounds should report 0 leaks");
    return "Lazy QT promote + extended benignRe OK";
});

test("31. v47: Book LRU evicts oldest book keys beyond 40 books", () => {
    const storage = {};
    const ctx = loadSandbox({}, storage);
    ctx.load("llm.js");
    for (let i = 1; i <= 42; i++) {
        const bid = "book_" + i;
        storage["gemini_story_state_v1_" + bid] = "state " + i;
        storage["memory_languages_" + bid] = "{}";
        ctx.llmTouchBookStorage(bid);
    }
    assert.strictEqual(storage["gemini_story_state_v1_book_1"], undefined, "book_1 should be evicted");
    assert.strictEqual(storage["memory_languages_book_2"], undefined, "book_2 should be evicted");
    assert.ok(storage["gemini_story_state_v1_book_42"], "book_42 should be retained");
    return "LRU 40-book eviction OK";
});

test("32. v48: Line-level pronoun patch fixes only leaked lines via 3.1-flash-lite MINIMAL", () => {
    const calls = [];
    const draft10 = [
        "1. Hắn bước vào đại sảnh.",
        "2. Tôi thấy có gì đó không ổn.",
        "3. Ngọn đèn trên trần khẽ rung.",
        "4. Cậu có nghe thấy tiếng bước chân không?",
        "5. Lâm Ngự khẽ gật đầu.",
        "6. Anh ấy quay người nhìn về phía cửa.",
        "7. Không khí bỗng trở nên lạnh lẽo.",
        "8. Hắn rút thanh dao găm ra.",
        "9. Mọi người đều nín thở chờ đợi.",
        "10. Cánh cửa sắt từ từ mở ra."
    ].join("\n");
    const ctx = loadSandbox(
        { api_key_lines: "k1", enable_deepseek: "false", use_context_bridge: "false", deepseek_memory_interval: "0", free_tier_model_cascade: "false", use_smart_aux_models: "false" },
        {},
        (url, opts) => {
            const b = JSON.parse(opts.body);
            calls.push({ url, body: b });
            if (calls.length === 1) {
                return { ok: true, status: 200, text: () => JSON.stringify({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: draft10 }] } }] }) };
            }
            return {
                ok: true,
                status: 200,
                text: () => JSON.stringify({
                    candidates: [{
                        finishReason: "STOP",
                        content: {
                            parts: [{
                                text: JSON.stringify({
                                    items: [
                                        { id: "1", translation: "2. Ta thấy có gì đó không ổn." },
                                        { id: "3", translation: "4. Ngươi có nghe thấy tiếng bước chân không?" },
                                        { id: "5", translation: "6. Hắn quay người nhìn về phía cửa." }
                                    ]
                                })
                            }]
                        }
                    }]
                })
            };
        }
    );
    ctx.load("translate.js");
    const res = ctx.execute("十行测试文本。\n".repeat(10), "zh", "vi", "chapterContent", "gemini-3.5-flash-lite", "vo-han-luu");
    assert.strictEqual(res.ok, true);
    assert.strictEqual(calls.length, 2);
    assert.ok(calls[1].url.includes("gemini-3.1-flash-lite"));
    assert.strictEqual(calls[1].body.generationConfig.thinkingConfig.thinkingLevel, "MINIMAL");
    const sentItems = JSON.parse(calls[1].body.contents[0].parts[0].text).items;
    assert.strictEqual(sentItems.length, 3, "Only 3 leaked lines should be sent");
    assert.ok(res.data.includes("2. Ta thấy có gì đó không ổn."));
    assert.ok(res.data.includes("1. Hắn bước vào đại sảnh."));
    assert.strictEqual(ctx.countForbiddenVietnamesePronouns(res.data), 0);
    return "Line-level pronoun patch 3/10 lines OK";
});

test("33. v48: Dedicated QT-Polish template deduplicates prompt & includes classical self-pronouns", () => {
    let capturedSys = "";
    const ctx = loadSandbox(
        { api_key_lines: "k1", enable_deepseek: "false", qt_polish_mode: "true", qt_polish_include_raw: "false" },
        {},
        (url, opts) => {
            capturedSys = JSON.parse(opts.body).systemInstruction.parts[0].text;
            return { ok: true, status: 200, text: () => JSON.stringify({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: "Thuộc hạ tham kiến bệ hạ." }] } }] }) };
        },
        { Qt: { translate: () => ({ translateText: "Thuộc hạ tham kiến bệ hạ." }) } }
    );
    ctx.load("translate.js");
    const res = ctx.execute("属下参见陛下。", "zh", "vi", "chapterContent", "gemini-3.5-flash-lite", "ngon-tinh-co-dai");
    assert.strictEqual(res.ok, true);
    assert.ok(!capturedSys.includes("Bạn là biên tập viên kiêm dịch giả văn học chuyên nghiệp"), "Should use dedicated QT-Polish template");
    assert.ok(capturedSys.lastIndexOf("<hard_pronoun_lock>") > 0);
    assert.ok(capturedSys.includes("属下") && capturedSys.includes("末将") && capturedSys.includes("妾身") && capturedSys.includes("在下"));
    return "Dedicated QT-Polish + classical exceptions OK";
});

test("34. v48: Story State Drift Guard preserves [XƯNG HÔ] when new update drops it", () => {
    const store = {};
    const ctx = loadSandbox({ use_context_bridge: "true" }, store);
    ctx.load("llm.js");
    ctx.llmSaveStoryState("b_drift", "[BỐI CẢNH] Đang ở tông môn.\n[XƯNG HÔ] Lâm Ngự -> Phùng lão sư: ta - ngài.");
    ctx.llmSaveStoryState("b_drift", "[BỐI CẢNH] Chương này chỉ có cảnh chiến đấu ác liệt trên đỉnh núi, không có lời thoại nào.");
    const saved = ctx.llmLoadStoryState("b_drift");
    assert.ok(saved.includes("[BỐI CẢNH] Chương này chỉ có cảnh chiến đấu"));
    assert.ok(saved.includes("[XƯNG HÔ] Lâm Ngự -> Phùng lão sư: ta - ngài."), "Previous [XƯNG HÔ] must be preserved");
    return "Story State Drift Guard OK";
});

test("35. v48: OpenAI-compatible rescue omits thinking field for OpenRouter/OpenAI, keeps it for Gitapihub", () => {
    const bodies = [];
    const ctx = loadSandbox(
        { enable_deepseek: "true", deepseek_api_key_lines: "sk-1", deepseek_endpoint: "https://openrouter.ai/api/v1/chat/completions" },
        {},
        (url, opts) => {
            bodies.push(JSON.parse(opts.body));
            return { ok: true, status: 200, text: () => JSON.stringify({ choices: [{ message: { content: "OK" }, finish_reason: "stop" }] }) };
        }
    );
    ctx.load("llm.js");
    const r1 = ctx.llmDeepSeekRequest("sys", "user", { model: "openai/gpt-4o-mini" }, 20000);
    assert.strictEqual(r1.text, "OK");
    assert.strictEqual(bodies[0].thinking, undefined, "OpenRouter must not receive thinking field");

    const ctx2 = loadSandbox(
        { enable_deepseek: "true", deepseek_api_key_lines: "sk-1", deepseek_endpoint: "https://api.gitapihub.com/v1/chat/completions" },
        {},
        (url, opts) => {
            bodies.push(JSON.parse(opts.body));
            return { ok: true, status: 200, text: () => JSON.stringify({ choices: [{ message: { content: "OK" }, finish_reason: "stop" }] }) };
        }
    );
    ctx2.load("llm.js");
    ctx2.llmDeepSeekRequest("sys", "user", {}, 20000);
    assert.deepStrictEqual(bodies[1].thinking, { type: "disabled" });
    return "OpenAI-compatible rescue thinking toggle OK";
});

test("36. v48: Smart Pool Picker switches analysis model to 3.5-flash-lite when 3.1-flash-lite is all RPD", () => {
    const now = 1700000000000;
    const RealDate = Date;
    function FakeDate(ms) { return ms !== undefined ? new RealDate(ms) : new RealDate(now); }
    FakeDate.now = () => now;

    const store = {};
    const ctx = loadSandbox({}, store, null, { Date: FakeDate });
    ctx.load("llm.js");
    const fp = ctx.llmKeyFingerprint("k1");
    const st = ctx.llmLoadState(now);
    st.buckets[ctx.llmBucketKey(fp, "gemini-3.1-flash-lite")] = { ts: [], lastAt: now, coolUntil: now + 3600000, coolReason: "rpd", rpmStreak: 0, rpmStreakAt: 0 };
    ctx.llmSaveState(st);

    const picked = ctx.llmPickAnalysisModel("gemini-3.5-flash-lite", ["k1"]);
    assert.strictEqual(picked, "gemini-3.5-flash-lite", "Should fall back to 3.5-flash-lite when 3.1 is all RPD");
    return "Smart Pool Picker OK";
});

test("37. v48: repairRemainingChinese threads deadlineMs and filters compact memory to fragments", () => {
    let capturedPrompt = "";
    const ctx = loadSandbox(
        { api_key_lines: "k1", enable_deepseek: "false" },
        {},
        (url, opts) => {
            capturedPrompt = JSON.parse(opts.body).systemInstruction.parts[0].text;
            return { ok: true, status: 200, text: () => JSON.stringify({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: JSON.stringify({ items: [{ id: "0", translation: "Thái Cổ Thần Quyết" }] }) }] } }] }) };
        }
    );
    ctx.load("translate.js");
    const mem = "BỘ NHỚ HIỆN CÓ (source=target):\n太古神诀=Thái Cổ Thần Quyết\n无关词=Từ Không Liên Quan";
    const out = ctx.repairRemainingChinese("gemini-3.5-flash-lite", ["k1"], "Hắn tu luyện 太古神诀.", "vi", mem, 2048, "b1", 20000, Date.now() + 20000);
    assert.ok(out.includes("Thái Cổ Thần Quyết"));
    assert.ok(capturedPrompt.includes("太古神诀=Thái Cổ Thần Quyết"));
    assert.ok(!capturedPrompt.includes("无关词=Từ Không Liên Quan"), "Unrelated memory entries should be filtered out");

    // Expired deadline should not call fetch
    let called = false;
    const ctxExp = loadSandbox({ api_key_lines: "k1", enable_deepseek: "false" }, {}, () => { called = true; return { ok: true, status: 200, text: () => "{}" }; });
    ctxExp.load("translate.js");
    ctxExp.repairRemainingChinese("gemini-3.5-flash-lite", ["k1"], "Hắn tu luyện 太古神诀.", "vi", "", 2048, "b1", 20000, Date.now() - 1000);
    assert.strictEqual(called, false, "Expired deadlineMs must skip fetch in repairRemainingChinese");
    return "Filtered fragment memory + deadlineMs threading OK";
});

test("38. v49: stripOuterCodeFence preserves full chapter when mid-chapter status box uses ```...```", () => {
    const midBoxChapter = "Lâm Ngự bước vào đại sảnh.\n```\nHP: 100/100\nMP: 50/50\n```\nHắn nhìn quanh một vòng rồi mỉm cười.";
    const ctx = loadSandbox(
        { api_key_lines: "k1", enable_deepseek: "false", use_context_bridge: "false", deepseek_memory_interval: "0", free_tier_model_cascade: "false", use_smart_aux_models: "false" },
        {},
        () => ({ ok: true, status: 200, text: () => JSON.stringify({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: midBoxChapter }] } }] }) })
    );
    ctx.load("translate.js");
    const res = ctx.execute("林御走进大厅。", "zh", "vi", "chapterContent", "gemini-3.5-flash-lite", "game-he-thong");
    assert.strictEqual(res.ok, true);
    assert.ok(res.data.includes("Lâm Ngự bước vào đại sảnh."), "Opening paragraph must not be stripped");
    assert.ok(res.data.includes("Hắn nhìn quanh một vòng rồi mỉm cười."), "Closing paragraph must not be stripped");
    assert.ok(!res.data.includes("```"), "Stray markdown fences should be cleaned for TTS");
    return "stripOuterCodeFence preserves mid-chapter box OK";
});

test("39. v49: requestTranslation reserves 25s for DeepSeek rescue & calls localConfig.reportApiKey", () => {
    const reported = [];
    let gemDeadlineSeen = 0;
    const ctx = loadSandbox(
        { api_key_lines: "k1", deepseek_api_key_lines: "sk-1", enable_deepseek: "true", deepseek_rescue_fallback: "true", free_tier_model_cascade: "false" },
        {},
        (url) => {
            if (url.includes("gitapihub")) {
                return { ok: true, status: 200, text: () => JSON.stringify({ choices: [{ message: { content: "Bản dịch cứu hộ." }, finish_reason: "stop" }] }) };
            }
            return { ok: false, status: 403, text: () => JSON.stringify({ error: { message: "API_KEY_INVALID" } }), headers: { get: () => null } };
        },
        {
            localConfig: {
                getItem: (k) => ({ api_key_lines: "k1", deepseek_api_key_lines: "sk-1", enable_deepseek: "true", deepseek_rescue_fallback: "true", free_tier_model_cascade: "false" }[k] ?? null),
                reportApiKey: (key, status, msg) => { reported.push([key, status]); }
            }
        }
    );
    ctx.load("translate.js");
    const now = Date.now();
    const res = ctx.requestTranslation(["k1"], "gemini-3.5-flash-lite", "sys", "text", 0.2, 2048, "b1", "zh", "vi", "chapterContent", 55000, "原文", now + 85000, false);
    assert.strictEqual(res.text, "Bản dịch cứu hộ.");
    assert.deepStrictEqual(reported, [["k1", "invalid"]]);
    return "25s rescue reserve + reportApiKey OK";
});

test("40. v49: cursorByModel offsets 3.1-flash-lite by +30 keys & isAux locks cascade to flash-lite", () => {
    const keys = [];
    for (let i = 1; i <= 60; i++) keys.push("k" + i);
    const ctx = loadSandbox({ free_tier_model_cascade: "true" }, {});
    ctx.load("llm.js");
    const st = ctx.llmLoadState(Date.now());
    const p35 = ctx.llmBuildKeyPlan(keys, "gemini-3.5-flash-lite", "b1", st, Date.now());
    const p31 = ctx.llmBuildKeyPlan(keys, "gemini-3.1-flash-lite", "b1", st, Date.now());
    assert.strictEqual(p35.queue[0].index, 0);
    assert.strictEqual(p31.queue[0].index, 30, "3.1-flash-lite should start +30 keys away from 3.5-flash-lite");

    const auxModels = ctx.llmGetCandidateModels({ _model: "gemini-3.1-flash-lite", _isCustom: false, _options: { isAux: true } });
    assert.ok(auxModels.every((m) => m.includes("flash-lite")), "isAux must stay within flash-lite models");
    return "cursorByModel +30 offset & isAux lite lock OK";
});

test("41. v49/v56: Mixed QT-Polish replacement (no duplicate bilingual lines) & compact QT glossary", () => {
    const ctx = loadSandbox({ qt_polish_mode: "true", qt_polish_include_raw: "false" }, {});
    ctx.load("translate.js");
    const built = ctx.buildSelectiveQtPolishInput(
        "第一行。\n第二行有六个生僻字词在这里。\n第三行。",
        "Dòng 1.\nDòng 2 có 六个生僻字词 ở đây.\nDòng 3."
    );
    assert.strictEqual(built.mode, "mixed");
    assert.ok(built.text.includes("Dòng 1."));
    assert.ok(built.text.includes("第二行有六个生僻字词在这里。"));
    assert.ok(!built.text.includes("<raw_chinese>"), "Must not emit bilingual <raw_chinese> on same line");

    const memPrompt = ctx.buildQtPolishMemoryPrompt({
        entries: [
            { rawSource: "林御", displaySource: "林御", target: "Lâm Ngự", kind: "character", note: "" },
            { rawSource: "神眼", displaySource: "神眼", target: "Thần Nhãn", kind: "term", note: "" }
        ],
        bookLocked: { "陈墨": "Trần Mặc" }
    }, "Lâm Ngự mở mắt.\n陈墨走进房间。");
    assert.ok(!memPrompt.includes("- 林御 => Lâm Ngự"), "Already-present Name should be compacted into lock line");
    assert.ok(memPrompt.includes("GIỮ NGUYÊN TÊN & THUẬT NGỮ CHUẨN") && memPrompt.includes("Lâm Ngự"), "Already-present Name must stay locked in compact line");
    assert.ok(memPrompt.includes("Thần Nhãn"), "Missing term should be kept");
    assert.ok(memPrompt.includes("- 陈墨 => Trần Mặc [name]"), "Chinese line in mixed mode must receive bookLocked glossary");
    return "Mixed QT-Polish + compact QT glossary OK";
});

test("42. v49: llmSaveStoryState preserves <- -> arrows & Drift Guard filters poisoned pronouns", () => {
    const store = {};
    const ctx = loadSandbox({ use_context_bridge: "true" }, store);
    ctx.load("llm.js");
    ctx.llmSaveStoryState("b_arrow", "[BỐI CẢNH] Đang ở đại sảnh.\n[XƯNG HÔ] Lâm Ngự <- Lê Niệm: học trưởng\nLâm Ngự -> Phùng lão sư: ta - ngài.");
    const s1 = ctx.llmLoadStoryState("b_arrow");
    assert.ok(s1.includes("Lâm Ngự <- Lê Niệm: học trưởng"), "<- ... -> must not be stripped as HTML");

    ctx.llmSaveStoryState("b_poison", "[BỐI CẢNH] Đang ở trường.\n[XƯNG HÔ] Lâm Ngự -> Tô Mộc: anh - em.");
    ctx.llmSaveStoryState("b_poison", "[BỐI CẢNH] Chương này chỉ có cảnh chiến đấu ác liệt trên sân thượng.");
    const s2 = ctx.llmLoadStoryState("b_poison");
    assert.ok(!s2.includes("anh - em"), "Poisoned [XƯNG HÔ] must not be preserved by Drift Guard");
    return "Arrow preservation + Drift Guard pronoun filter OK";
});

test("43. v49: translationIsMemoryTerm blocks common nouns & translationNormalizeEntityTarget fixes capitalization", () => {
    const ctx = loadSandbox({}, {});
    ctx.load("prompts.js");
    assert.strictEqual(ctx.translationIsMemoryTerm("少女", "cô gái", "一个少女走了过来。", true), false);
    assert.strictEqual(ctx.translationIsMemoryTerm("林御的", "của Lâm Ngự", "林御的眼睛。", true), false);
    assert.strictEqual(ctx.translationIsMemoryTerm("林御", "Lâm Ngự", "林御走了过来。", true), true);

    assert.strictEqual(ctx.translationNormalizeEntityTarget("沈冰淼", "thẩm băng miểu", "character", true), "Thẩm Băng Miểu");
    assert.strictEqual(ctx.translationNormalizeEntityTarget("林学长", "Lâm Học Trưởng", "character", true), "Lâm học trưởng");
    assert.strictEqual(ctx.translationNormalizeEntityTarget("老王", "Lão Vương", "character", true), "lão Vương");
    return "Stopwords + Rule #2 entity normalization OK";
});

test("44. v49: Extended benign pronouns, Vietnamese TTS Đ/Full-Width/「...」 fixes, & capture-context Gemini default", () => {
    const ctx = loadSandbox({}, {});
    ctx.load("translate.js");
    assert.strictEqual(ctx.countForbiddenVietnamesePronouns("Lão ăn mày dáng vẻ thanh tao, đầy tớ và vua tôi đều kính nể."), 0);

    const san = ctx.sanitizeTranslationOutput("Hắn dừng lại.Đột nhiên【Cấp Ｓ：１００％】hắn nói: “Ngươi dùng 「Mắt」 sao?”\n* * *\nHết.", "原文", "vi");
    assert.ok(san.includes("lại. Đột nhiên"), "Should space after period before Vietnamese Đ");
    assert.ok(san.includes("【Cấp S:100%】"), "Should normalize Full-Width ASCII");
    assert.ok(san.includes("“Ngươi dùng 'Mắt' sao?”"), "Nested 「...」 inside “...” should become '...'");
    assert.ok(!san.includes("* * *"), "Spaced scene break should be stripped");

    let usedUrl = "";
    const ctxCap = loadSandbox(
        { api_key_lines: "k1", deepseek_api_key_lines: "sk-1", enable_deepseek: "true", deepseek_context_engine: "false", use_context_bridge: "true" },
        {},
        (url) => {
            usedUrl = url;
            return { ok: true, status: 200, text: () => JSON.stringify({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: JSON.stringify({ story_state: "[BỐI CẢNH] Đang ở phòng thí nghiệm rộng lớn.", tail: "Hắn mở cửa bước ra ngoài." }) }] } }] }) };
        },
        { localBook: { getInfo: () => ({ id: "b1", lastReadChapterIndex: 1 }), getChapterContent: () => ({ content: "Đây là nội dung chương đủ dài để thu thập ngữ cảnh bằng Gemini miễn phí." }) } }
    );
    ctxCap.load("capture-context.js");
    const capRes = ctxCap.execute();
    assert.strictEqual(capRes.ok, true);
    assert.ok(usedUrl.includes("generativelanguage.googleapis.com"), "capture-context should use Gemini when 2.2=OFF");
    return "Pronoun/TTS fixes + capture-context Gemini default OK";
});

test("45. v50: QT dictionary overrides stale translation_memory ('Thần thâu' vs 'Thần Túy') & <glossary> wins Recency", () => {
    let capturedSys = "";
    const upserted = [];
    const mockBook = {
        getInfo: () => ({ id: "b_thief", lastReadChapterIndex: 5 }),
        getNames: () => ({}),
        getQtNames: () => ({ "神偷": "Thần thâu" }),
        getQtVietPhrases: () => ({})
    };
    const dbRows = [
        { key: "神偷", value: JSON.stringify({ target: "Thần Túy", kind: "term", note: "" }) }
    ];
    const ctx = loadSandbox(
        { api_key_lines: "k1", enable_deepseek: "false", qt_polish_mode: "true", qt_polish_include_raw: "false", use_context_bridge: "true", use_translation_memory: "true" },
        { gemini_story_state_v1_b_thief: "[BỐI CẢNH] Hắn là Thần Túy nổi danh." },
        (url, opts) => {
            capturedSys = JSON.parse(opts.body).systemInstruction.parts[0].text;
            return { ok: true, status: 200, text: () => JSON.stringify({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: "Thần thâu khẽ mỉm cười." }] } }] }) };
        },
        {
            localBook: mockBook,
            localDatabase: {
                count: () => dbRows.length,
                list: () => dbRows,
                get: () => null,
                upsertAll: (bid, tbl, recs) => { upserted.push(...recs); return recs.length; },
                clear: () => true
            },
            Qt: { translate: () => ({ translateText: "Thần thâu khẽ mỉm cười." }) }
        }
    );
    ctx.load("translate.js");
    const res = ctx.execute("神偷微微一笑。", "zh", "vi", "chapterContent", "gemini-3.5-flash-lite", "huyen-huyen");
    assert.strictEqual(res.ok, true);
    assert.ok(upserted.some((r) => r.key === "神偷" && r.value.includes("Thần thâu")), "Stale translation_memory must be healed to Thần thâu");
    assert.ok(!capturedSys.includes("Thần thâu (gốc: 神偷) => Thần Túy"), "Must never emit reversed rule forcing Thần Túy");
    assert.ok(capturedSys.includes("GIỮ NGUYÊN TÊN & THUẬT NGỮ CHUẨN") && capturedSys.includes("Thần thâu"), "QT-Polish must lock Thần thâu");
    assert.ok(capturedSys.lastIndexOf("<glossary>") > capturedSys.lastIndexOf("<story_state>"), "<glossary> must follow <story_state> for Recency");
    assert.ok(capturedSys.lastIndexOf("<hard_pronoun_lock>") > capturedSys.lastIndexOf("<glossary>"), "<hard_pronoun_lock> must remain last");
    return "QT override + DB self-heal + Recency order OK";
});

test("46. v50: Eco Mode repairs 1-7 rare/radical Han chars when QT cannot translate them", () => {
    let calls = 0;
    const ctx = loadSandbox(
        { api_key_lines: "k1", enable_deepseek: "false", free_tier_eco_mode: "true", deepseek_context_engine: "false", use_context_bridge: "false", free_tier_model_cascade: "false" },
        {},
        () => {
            calls++;
            if (calls === 1) {
                return { ok: true, status: 200, text: () => JSON.stringify({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: "Con 饕餮 và 〇 đang gầm gừ." }] } }] }) };
            }
            return {
                ok: true,
                status: 200,
                text: () => JSON.stringify({
                    candidates: [{
                        finishReason: "STOP",
                        content: { parts: [{ text: JSON.stringify({ items: [{ id: "0", translation: "Thao Thiết" }, { id: "1", translation: "linh" }] }) }] }
                    }]
                })
            };
        },
        { Qt: { translate: (s) => ({ translateText: s }) } }
    );
    ctx.load("translate.js");
    const res = ctx.execute("饕餮和〇在低吼。", "zh", "vi", "chapterContent", "gemini-3.5-flash-lite", "huyen-huyen");
    assert.strictEqual(res.ok, true);
    assert.strictEqual(calls, 2, "Must trigger AI repair even for < 8 Han chars when QT fails");
    assert.strictEqual(ctx.countChinese(res.data), 0, "Output must have 0 remaining Han chars");
    assert.ok(res.data.includes("Thao Thiết"));
    return "1-7 rare Han AI repair OK";
});

test("47. v50: Unclosed <raw_chinese> preserves tail & missing_tail truncation triggers auto-retry", () => {
    const ctxSan = loadSandbox({}, {});
    ctxSan.load("translate.js");
    const unclosedOut = "Đoạn 1 bình thường.\nĐoạn 2 có thẻ lỗi <raw_chinese> câu gốc bị kẹt\nĐoạn cuối chương vẫn phải được giữ nguyên vẹn.";
    const cleaned = ctxSan.sanitizeTranslationOutput(unclosedOut, "原文", "vi");
    assert.ok(cleaned.includes("Đoạn cuối chương vẫn phải được giữ nguyên vẹn."), "Unclosed <raw_chinese> must only strip its own line");

    const origLines = [];
    for (let i = 1; i <= 7; i++) {
        origLines.push("第" + i + "段：林御在幽暗的走廊里缓缓前行，仔细观察着墙壁上诡异的壁画与古老的符文，心中暗自警惕着随时可能出现的危险。");
    }
    origLines.push("第8段：突然之间，教堂钟楼传来沉闷的钟声，铁门缓缓开启，露出里面闪耀着金光的宝箱。");
    origLines.push("第9段：黎念握紧手中长剑，转身对林御说道，必须立刻摧毁祭坛上的水晶球才能逃离幻境。");
    origLines.push("第10段：伴随着轰鸣声，整座古堡开始剧烈震动，两人纵身跃入传送阵消失在夜色之中。");
    const orig10 = origLines.join("\n");
    const qtLines = [];
    for (let i = 1; i <= 7; i++) {
        qtLines.push("Đoạn " + i + ": Lâm Ngự tại u ám hành lang chậm rãi tiến lên, cẩn thận quan sát vách tường quỷ dị bích họa cùng cổ xưa phù văn, trong lòng âm thầm cảnh giác nguy hiểm.");
    }
    qtLines.push("Đoạn 8: Đột nhiên tháp chuông nhà thờ truyền đến tiếng chuông trầm đục, cửa sắt từ từ mở ra, lộ ra bảo rương lấp lánh ánh vàng.");
    qtLines.push("Đoạn 9: Lê Niệm nắm chặt trường kiếm trong tay, xoay người nói với Lâm Ngự rằng phải lập tức phá hủy quả cầu pha lê trên tế đàn mới thoát khỏi huyễn cảnh.");
    qtLines.push("Đoạn 10: Kèm theo tiếng ầm vang, cả tòa cổ bảo bắt đầu rung chuyển dữ dội, hai người tung người nhảy vào trận pháp truyền tống biến mất trong màn đêm.");
    const trunc7 = qtLines.slice(0, 7).join("\n");
    const full10 = qtLines.join("\n");
    let calls = 0;
    const ctxTrunc = loadSandbox(
        { api_key_lines: "k1", enable_deepseek: "false", use_context_bridge: "false", deepseek_memory_interval: "0", free_tier_model_cascade: "false", use_smart_aux_models: "false" },
        {},
        () => {
            calls++;
            const out = calls === 1 ? trunc7 : full10;
            return { ok: true, status: 200, text: () => JSON.stringify({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: out }] } }] }) };
        },
        {
            Qt: {
                translate: (s) => {
                    const str = String(s || "");
                    if (str.indexOf("第8段") >= 0 && str.indexOf("第1段") < 0) {
                        return { translateText: qtLines.slice(7).join("\n") };
                    }
                    return { translateText: full10 };
                }
            }
        }
    );
    ctxTrunc.load("translate.js");
    const res = ctxTrunc.execute(orig10, "zh", "vi", "chapterContent", "gemini-3.5-flash-lite", "vo-han-luu");
    assert.strictEqual(res.ok, true);
    assert.strictEqual(calls, 2, "Missing tail (7/10 paragraphs) must trigger automatic retry");
    assert.ok(res.data.includes("Đoạn 10:"), "Retried output must include final paragraph");
    return "Unclosed tag safe + missing_tail auto-retry OK";
});

test("48. v51: Lazy fetch() timing measures response.text(), triggers heavy overload & reserves >=55s DeepSeek rescue", () => {
    let now = 1700000000000;
    const RealDate = Date;
    function FakeDate(ms) { return new RealDate(ms === undefined ? now : ms); }
    FakeDate.now = () => now;
    const store = {};
    let dsTimeoutSeen = 0;
    let gemCalls = 0;
    const ctx = loadSandbox(
        {
            api_key_lines: "k1\nk2",
            deepseek_api_key_lines: "sk-1",
            enable_deepseek: "true",
            deepseek_rescue_fallback: "true",
            free_tier_model_cascade: "true"
        },
        store,
        (url, opts) => {
            if (url.includes("gitapihub")) {
                dsTimeoutSeen = opts.timeout;
                return {
                    ok: true,
                    status: 200,
                    text: () => {
                        now += 15000;
                        return JSON.stringify({ choices: [{ message: { content: "Bản dịch cứu hộ DeepSeek thành công." }, finish_reason: "stop" }] });
                    }
                };
            }
            gemCalls++;
            // Simulate vBook lazy fetch(): fetch() returns in 0ms; time advances only when reading .ok/.status/.text()
            return {
                get ok() { return false; },
                get status() { return 504; },
                text: () => {
                    now += 26000;
                    return "";
                }
            };
        },
        { Date: FakeDate }
    );
    ctx.load("translate.js");
    const res = ctx.requestTranslation(
        ["k1", "k2"],
        "gemini-3.8-flash",
        "sys",
        "text",
        0.2,
        2048,
        "b1",
        "zh",
        "vi",
        "chapterContent",
        55000,
        "原文",
        now + 85000,
        false
    );
    assert.strictEqual(res.error, "");
    assert.strictEqual(res.text, "Bản dịch cứu hộ DeepSeek thành công.");
    assert.strictEqual(gemCalls, 2, "Must hand off to DeepSeek after 2 slow 504s");
    assert.ok(dsTimeoutSeen >= 40000, "DeepSeek rescue must receive >= 40s timeout within 95s ceiling after slow Gemini 504s");
    const st = JSON.parse(store.gemini_ft_state_v2);
    assert.ok(st.modelOverload["gemini-3.8-flash"] && st.modelOverload["gemini-3.8-flash"].streak === 1 && !st.modelOverload["gemini-3.8-flash"].until, "1st 504 must record streak=1 without locking all 60 keys");
    const errs = JSON.parse(store.gemini_recent_errors_v1);
    assert.ok(errs.some((e) => e.stage === "RESCUE" && e.detail.includes("(26s")), "Error log must record real elapsed seconds (26s), not 0s");
    return "Lazy fetch timing + >=55s DeepSeek rescue OK";
});

test("49. v51: 503 overload cooldown, instant DeepSeek bypass when all Gemini overloaded, & DeepSeek key/thinking fallback", () => {
    let now = 1700000000000;
    const RealDate = Date;
    function FakeDate(ms) { return new RealDate(ms === undefined ? now : ms); }
    FakeDate.now = () => now;
    const store = {};
    let gemCalls = 0;
    let dsCalls = 0;
    const seenBodies = [];
    const ctx = loadSandbox(
        {
            api_key_lines: "k1\nk2",
            deepseek_api_key_lines: "sk-1\nsk-2",
            enable_deepseek: "true",
            deepseek_rescue_fallback: "true",
            free_tier_model_cascade: "false"
        },
        store,
        (url, opts) => {
            if (url.includes("gitapihub")) {
                dsCalls++;
                const b = JSON.parse(opts.body);
                seenBodies.push({ auth: opts.headers.Authorization, hasThinking: "thinking" in b });
                if (dsCalls === 1) {
                    return { ok: false, status: 504, text: () => "" };
                }
                if (dsCalls === 2) {
                    return { ok: false, status: 400, text: () => JSON.stringify({ error: { message: "Unknown parameter: thinking" } }) };
                }
                return { ok: true, status: 200, text: () => JSON.stringify({ choices: [{ message: { content: "Cứu hộ tức thì OK." }, finish_reason: "stop" }] }) };
            }
            gemCalls++;
            return { ok: false, status: 503, text: () => JSON.stringify({ error: { message: "The model is overloaded." } }) };
        },
        { Date: FakeDate }
    );
    ctx.load("translate.js");

    // 1st chapter: 2x HTTP 503 on gemini-3.5-flash-lite activates 3-min modelOverload, then DeepSeek rescues (504 on sk-1 -> 400 thinking on sk-2 -> retry without thinking on sk-1)
    const r1 = ctx.requestTranslation(["k1", "k2"], "gemini-3.5-flash-lite", "sys", "text", 0.2, 2048, "b1", "zh", "vi", "chapterContent", 55000, "原文", now + 85000, false);
    assert.strictEqual(r1.text, "Cứu hộ tức thì OK.");
    assert.strictEqual(gemCalls, 2);
    assert.strictEqual(dsCalls, 3);
    assert.strictEqual(seenBodies[0].auth, "Bearer sk-1");
    assert.strictEqual(seenBodies[1].auth, "Bearer sk-2");
    assert.strictEqual(seenBodies[2].hasThinking, false, "400 thinking error must retry without thinking field");

    // 2nd chapter while Gemini is still in 503 overload: must bypass Gemini with 0 calls and rescue immediately
    const r2 = ctx.requestTranslation(["k1", "k2"], "gemini-3.5-flash-lite", "sys", "text", 0.2, 2048, "b1", "zh", "vi", "chapterContent", 55000, "原文", now + 85000, false);
    assert.strictEqual(r2.text, "Cứu hộ tức thì OK.");
    assert.strictEqual(gemCalls, 2, "Overloaded Gemini must be bypassed in 0ms when DeepSeek rescue is enabled");
    return "503 cooldown + 0ms bypass + DeepSeek key/thinking fallback OK";
});

test("50. v52: Work around vBook Lrq8 CoroutineScope poisoning after 30s 504 via Script.execute isolated fetch", () => {
    function makeMockScriptBridge(freshHandler) {
        let handleSeq = 0;
        const handles = {};
        return {
            execute: (scriptCode, funcName, inputArg) => {
                const childCtx = {
                    JSBridge: {
                        execFunction: (arr) => {
                            const fn = arr[0];
                            if (fn === "Http_fetch") {
                                const hId = "iso-h-" + (++handleSeq);
                                handles[hId] = freshHandler(arr[1], JSON.parse(arr[2] || "{}"));
                                return hId;
                            }
                            const resp = handles[arr[1]];
                            if (fn === "HttpResponse_ok") return Boolean(resp && resp.ok);
                            if (fn === "HttpResponse_status") return Number(resp && resp.status || 0);
                            if (fn === "HttpResponse_text") return resp && typeof resp.text === "function" ? resp.text() : "";
                            if (fn === "HttpResponse_header") return resp && resp.headers ? (resp.headers[String(arr[2] || "").toLowerCase()] || "") : "";
                            return null;
                        }
                    },
                    JSON
                };
                vm.createContext(childCtx);
                vm.runInContext(String(scriptCode), childCtx);
                return childCtx[funcName](inputArg);
            }
        };
    }

    // Case A: Cascade enabled — 30s 504 on gemini-3.8-flash poisons main fetch(), gemini-3.5-flash-lite succeeds via Script.execute
    let nowA = 1700000000000;
    const RealDate = Date;
    function FakeDateA(ms) { return new RealDate(ms === undefined ? nowA : ms); }
    FakeDateA.now = () => nowA;
    let mainPoisonedA = false;
    let isoCallsA = 0;
    const ctxA = loadSandbox(
        { api_key_lines: "k1\nk2", deepseek_api_key_lines: "sk-1", enable_deepseek: "true", deepseek_rescue_fallback: "true", free_tier_model_cascade: "true" },
        {},
        (url, opts) => {
            if (mainPoisonedA) return { ok: false, status: 504, text: () => "" };
            mainPoisonedA = true;
            nowA += 30000;
            return { ok: false, status: 504, text: () => "" };
        },
        {
            Date: FakeDateA,
            Script: makeMockScriptBridge((url) => {
                isoCallsA++;
                nowA += 2000;
                return { ok: true, status: 200, text: () => JSON.stringify({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: "Dịch thành công qua Script.execute!" }] } }] }) };
            })
        }
    );
    ctxA.load("translate.js");
    const resA = ctxA.requestTranslation(["k1", "k2"], "gemini-3.8-flash", "sys", "text", 0.2, 2048, "b1", "zh", "vi", "chapterContent", 55000, "原文", nowA + 85000, false);
    assert.strictEqual(resA.error, "");
    assert.strictEqual(resA.text, "Dịch thành công qua Script.execute!");
    assert.strictEqual(isoCallsA, 1, "Must use Script.execute once main scope is poisoned");

    // Case B: Cascade disabled — 30s 504 on gemini-3.6-flash poisons main fetch(), DeepSeek rescue succeeds on 1st try via Script.execute
    let nowB = 1700000000000;
    function FakeDateB(ms) { return new RealDate(ms === undefined ? nowB : ms); }
    FakeDateB.now = () => nowB;
    let mainPoisonedB = false;
    let isoGemCallsB = 0;
    let isoDsCallsB = 0;
    const ctxB = loadSandbox(
        { api_key_lines: "k1\nk2", deepseek_api_key_lines: "sk-1", enable_deepseek: "true", deepseek_rescue_fallback: "true", free_tier_model_cascade: "false" },
        {},
        () => {
            if (mainPoisonedB) return { ok: false, status: 504, text: () => "" };
            mainPoisonedB = true;
            nowB += 30000;
            return { ok: false, status: 504, text: () => "" };
        },
        {
            Date: FakeDateB,
            Script: makeMockScriptBridge((url) => {
                if (url.includes("gitapihub")) {
                    isoDsCallsB++;
                    nowB += 4000;
                    return { ok: true, status: 200, text: () => JSON.stringify({ choices: [{ message: { content: "DeepSeek cứu hộ qua Script.execute!" }, finish_reason: "stop" }] }) };
                }
                isoGemCallsB++;
                nowB += 20000;
                return { ok: false, status: 504, text: () => "" };
            })
        }
    );
    ctxB.load("translate.js");
    const resB = ctxB.requestTranslation(["k1", "k2"], "gemini-3.6-flash", "sys", "text", 0.2, 2048, "b1", "zh", "vi", "chapterContent", 55000, "原文", nowB + 85000, false);
    assert.strictEqual(resB.error, "");
    assert.strictEqual(resB.text, "DeepSeek cứu hộ qua Script.execute!");
    assert.strictEqual(isoGemCallsB, 1, "2nd Gemini attempt should use isolated fetch");
    assert.strictEqual(isoDsCallsB, 1, "DeepSeek rescue must succeed on 1st try via Script.execute");
    return "Cascade + DeepSeek rescue bypass Lrq8 poison via Script.execute OK";
});

test("51. v52: DeepSeek Gitapihub top-level message parsing & self-heal when main scope pre-poisoned", () => {
    const store = {};
    const ctx401 = loadSandbox(
        { deepseek_api_key_lines: "sk-bad", enable_deepseek: "true" },
        store,
        () => ({ ok: false, status: 401, text: () => JSON.stringify({ code: "authentication_error", message: "API key sai từ Gitapihub" }) })
    );
    ctx401.load("llm.js");
    const r401 = ctx401.llmDeepSeekRequest("sys", "user", {}, 30000);
    assert.ok(r401.error.includes("API key sai từ Gitapihub"), "Must parse top-level message from Gitapihub JSON");

    const ctxHtml = loadSandbox(
        { deepseek_api_key_lines: "sk-1", enable_deepseek: "true" },
        {},
        () => ({ ok: false, status: 502, text: () => "<html><body>502 Bad Gateway</body></html>" })
    );
    ctxHtml.load("llm.js");
    const rHtml = ctxHtml.llmDeepSeekRequest("sys", "user", {}, 30000);
    assert.ok(rHtml.error.includes("502 Bad Gateway"), "Must extract stripped HTML snippet on non-JSON error");

    let isoCalls = 0;
    const ctxHeal = loadSandbox(
        { deepseek_api_key_lines: "sk-1", enable_deepseek: "true" },
        {},
        () => ({ ok: false, status: 504, text: () => "" }),
        {
            Script: {
                execute: (scriptCode, funcName, inputArg) => {
                    isoCalls++;
                    const childCtx = {
                        JSBridge: {
                            execFunction: (arr) => {
                                if (arr[0] === "Http_fetch") return "h1";
                                if (arr[0] === "HttpResponse_ok") return true;
                                if (arr[0] === "HttpResponse_status") return 200;
                                if (arr[0] === "HttpResponse_text") return JSON.stringify({ choices: [{ message: { content: "Self-healed!" }, finish_reason: "stop" }] });
                                return "";
                            }
                        },
                        JSON
                    };
                    vm.createContext(childCtx);
                    vm.runInContext(String(scriptCode), childCtx);
                    return childCtx[funcName](inputArg);
                }
            }
        }
    );
    ctxHeal.load("llm.js");
    const rHeal = ctxHeal.llmDeepSeekRequest("sys", "user", {}, 30000);
    assert.strictEqual(rHeal.error, "");
    assert.strictEqual(rHeal.text, "Self-healed!");
    assert.strictEqual(isoCalls, 1, "Pre-poisoned 0s empty 504 must self-heal immediately via Script.execute");
    return "Gitapihub error parsing + pre-poisoned self-heal OK";
});

test("52. v53: 1.3b main_thinking_level modes (balanced/auto/minimal/low/medium), 42s heavy cap & 4-min overload cooldown", () => {
    const ctxBal = loadSandbox({ free_tier_model_cascade: "true" }, {}, (url, opts) => {
        return { ok: true, status: 200, text: () => JSON.stringify({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: "OK" }] } }] }) };
    });
    ctxBal.load("llm.js");
    assert.strictEqual(ctxBal.LLM_COOLDOWN_MODEL_OVERLOAD_MS, 120000, "Overload cooldown must be 2 minutes (120000ms)");

    const bHyd = ctxBal.llmBuildBody("gemini-4-hydrogen", "sys", "txt", {});
    const bLite = ctxBal.llmBuildBody("gemini-3.5-flash-lite", "sys", "txt", {});
    const bAux = ctxBal.llmBuildBody("gemini-3.5-flash-lite", "sys", "txt", { isAux: true });
    const b25 = ctxBal.llmBuildBody("gemini-2.5-flash-lite", "sys", "txt", {});
    assert.strictEqual(bHyd.payload.generationConfig.thinkingConfig.thinkingLevel, "LOW", "balanced: heavy model clamps to minThinkingLevel LOW");
    assert.strictEqual(bLite.payload.generationConfig.thinkingConfig.thinkingLevel, "LOW", "balanced: flash-lite main uses LOW");
    assert.strictEqual(bAux.payload.generationConfig.thinkingConfig.thinkingLevel, "MINIMAL", "isAux must always keep MINIMAL");
    assert.strictEqual(b25.payload.generationConfig.thinkingConfig.thinkingBudget, 512, "balanced: 2.5-flash-lite maps LOW -> 512");

    let seenHeavyTimeout = 0;
    const ctxCap = loadSandbox({ free_tier_model_cascade: "true" }, {}, (url, opts) => {
        seenHeavyTimeout = opts.timeout;
        return { ok: true, status: 200, text: () => JSON.stringify({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: "OK" }] } }] }) };
    });
    ctxCap.load("llm.js");
    ctxCap.llmRequest(["k1"], ctxCap.llmBuildBody("gemini-4-hydrogen", "s", "t", {}), 55000);
    assert.strictEqual(seenHeavyTimeout, 36000, "Heavy model timeout cap with fallback must be 36000ms");

    const ctxAuto = loadSandbox({ main_thinking_level: "auto" }, {});
    ctxAuto.load("llm.js");
    assert.strictEqual(ctxAuto.llmBuildBody("gemini-4-hydrogen", "s", "t", {}).payload.generationConfig.thinkingConfig.thinkingLevel, "LOW");
    assert.strictEqual(ctxAuto.llmBuildBody("gemini-3.5-flash-lite", "s", "t", {}).payload.generationConfig.thinkingConfig.thinkingLevel, "MINIMAL");
    assert.strictEqual(ctxAuto.llmBuildBody("gemini-2.5-flash-lite", "s", "t", {}).payload.generationConfig.thinkingConfig.thinkingBudget, 0);

    const ctxMed = loadSandbox({ main_thinking_level: "medium" }, {});
    ctxMed.load("llm.js");
    assert.strictEqual(ctxMed.llmBuildBody("gemini-4-hydrogen", "s", "t", {}).payload.generationConfig.thinkingConfig.thinkingLevel, "MEDIUM");
    assert.strictEqual(ctxMed.llmBuildBody("gemini-3.5-flash-lite", "s", "t", {}).payload.generationConfig.thinkingConfig.thinkingLevel, "MEDIUM");
    assert.strictEqual(ctxMed.llmBuildBody("gemini-3.5-flash-lite", "s", "t", { isAux: true }).payload.generationConfig.thinkingConfig.thinkingLevel, "MINIMAL");
    assert.strictEqual(ctxMed.llmBuildBody("gemini-2.5-flash-lite", "s", "t", {}).payload.generationConfig.thinkingConfig.thinkingBudget, 1024);

    const ctxMin = loadSandbox({ main_thinking_level: "minimal" }, {});
    ctxMin.load("llm.js");
    assert.strictEqual(ctxMin.llmBuildBody("gemini-4-hydrogen", "s", "t", {}).payload.generationConfig.thinkingConfig.thinkingLevel, "LOW", "minimal: hydrogen safely clamps to LOW");
    assert.strictEqual(ctxMin.llmBuildBody("gemini-3.5-flash-lite", "s", "t", {}).payload.generationConfig.thinkingConfig.thinkingLevel, "MINIMAL", "minimal: flash-lite uses MINIMAL");
    assert.strictEqual(ctxMin.llmBuildBody("gemini-2.5-flash-lite", "s", "t", {}).payload.generationConfig.thinkingConfig.thinkingBudget, 0);
    return "1.3b thinking modes + minThinkingLevel clamp + 42s heavy cap + 4m overload cooldown OK";
});

test("53. v53: <prose_examples> injected for chapterContent vi before <glossary>/<hard_pronoun_lock>, omitted for TOC, and stripped if echoed", () => {
    const promptsSeen = [];
    const ctx = loadSandbox(
        { api_key_lines: "k1", use_translation_memory: "true", free_tier_eco_mode: "true" },
        {},
        (url, opts) => {
            const b = JSON.parse(opts.body);
            promptsSeen.push(b.systemInstruction.parts[0].text);
            return { ok: true, status: 200, text: () => JSON.stringify({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: "Hắn quan sát một lượt, thoáng lộ vẻ kinh ngạc." }] } }] }) };
        },
        {
            localBook: {
                getInfo: () => ({ id: "b_v53", lastReadChapterIndex: 1 }),
                getNames: () => ({ "林御": "Lâm Ngự" }),
                getQtNames: () => ({}),
                getQtVietPhrases: () => ({})
            }
        }
    );
    ctx.load("translate.js");
    const rCh = ctx.execute("林御进行了一番观察。", "zh", "vi", "chapterContent", "gemini-3.5-flash-lite", "do-thi");
    assert.strictEqual(rCh.ok, true);
    const sysCh = promptsSeen[0];
    const exIdx = sysCh.indexOf("<prose_examples>");
    const glIdx = sysCh.indexOf("<glossary>");
    const lockIdx = sysCh.lastIndexOf("<hard_pronoun_lock>");
    assert.ok(exIdx >= 0, "chapterContent zh->vi must include <prose_examples>");
    assert.ok(glIdx > exIdx && lockIdx > glIdx, "<prose_examples> must precede <glossary> and <hard_pronoun_lock> (last)");
    const exBlock = sysCh.substring(exIdx, sysCh.indexOf("</prose_examples>") + 17);
    assert.strictEqual(ctx.countForbiddenVietnamesePronouns(exBlock), 0, "<prose_examples> must contain 0 forbidden Vietnamese pronouns");

    const rToc = ctx.execute("第1章 初入", "zh", "vi", "tableOfContent", "gemini-3.5-flash-lite", "do-thi");
    assert.strictEqual(rToc.ok, true);
    if (promptsSeen.length > 1) {
        assert.strictEqual(promptsSeen[1].indexOf("<prose_examples>"), -1, "tableOfContent must omit <prose_examples>");
    }
    assert.strictEqual(ctx.llmStripThinkTags("<prose_examples>leak</prose_examples>Bản dịch sạch."), "Bản dịch sạch.");
    return "<prose_examples> ordering + TOC omission + tag strip OK";
});

test("54. v54: Gemini HTTP 400 unsupported thinkingLevel auto-retries with LOW or stripped thinkingConfig", () => {
    const seenLevels1 = [];
    const ctx1 = loadSandbox(
        { main_thinking_level: "minimal", free_tier_model_cascade: "false" },
        {},
        (url, opts) => {
            const b = JSON.parse(opts.body);
            const lv = b.generationConfig && b.generationConfig.thinkingConfig ? b.generationConfig.thinkingConfig.thinkingLevel : "NONE";
            seenLevels1.push(lv);
            if (lv === "MINIMAL") {
                return { ok: false, status: 400, text: () => JSON.stringify({ error: { message: "Thinking level MINIMAL is not supported for this model. Please retry with other thinking level." } }) };
            }
            return { ok: true, status: 200, text: () => JSON.stringify({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: "Retry LOW OK" }] } }] }) };
        }
    );
    ctx1.load("llm.js");
    const r1 = ctx1.llmRequest(["k1"], ctx1.llmBuildBody("gemini-3.5-flash-lite", "s", "t", {}), 30000);
    assert.strictEqual(r1.error, "");
    assert.strictEqual(r1.text, "Retry LOW OK");
    assert.deepStrictEqual(seenLevels1, ["MINIMAL", "LOW"]);

    const seenLevels2 = [];
    const ctx2 = loadSandbox(
        { main_thinking_level: "low", free_tier_model_cascade: "false" },
        {},
        (url, opts) => {
            const b = JSON.parse(opts.body);
            const hasTc = Boolean(b.generationConfig && b.generationConfig.thinkingConfig);
            seenLevels2.push(hasTc ? b.generationConfig.thinkingConfig.thinkingLevel : "STRIPPED");
            if (hasTc) {
                return { ok: false, status: 400, text: () => JSON.stringify({ error: { message: "Thinking level LOW is not supported for this model." } }) };
            }
            return { ok: true, status: 200, text: () => JSON.stringify({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: "Retry stripped OK" }] } }] }) };
        }
    );
    ctx2.load("llm.js");
    const r2 = ctx2.llmRequest(["k1"], ctx2.llmBuildBody("gemini-4-hydrogen", "s", "t", {}), 30000);
    assert.strictEqual(r2.error, "");
    assert.strictEqual(r2.text, "Retry stripped OK");
    assert.deepStrictEqual(seenLevels2, ["LOW", "STRIPPED"]);
    return "HTTP 400 thinkingLevel auto-retry (MINIMAL->LOW & strip) OK";
});

test("55. v55: Gemini 3.x flash-lite omits temperature when thinking is active (LOW/MEDIUM), preserves it when MINIMAL", () => {
    const ctxBal = loadSandbox({ main_thinking_level: "balanced" }, {});
    ctxBal.load("llm.js");
    const bLiteLow = ctxBal.llmBuildBody("gemini-3.5-flash-lite", "s", "t", { temperature: 0.35 });
    const bLiteAux = ctxBal.llmBuildBody("gemini-3.5-flash-lite", "s", "t", { temperature: 0.35, isAux: true });
    assert.strictEqual(bLiteLow.payload.generationConfig.thinkingConfig.thinkingLevel, "LOW");
    assert.strictEqual(bLiteLow.payload.generationConfig.temperature, undefined, "3.5-flash-lite with LOW thinking must omit temperature");
    assert.strictEqual(bLiteAux.payload.generationConfig.thinkingConfig.thinkingLevel, "MINIMAL");
    assert.strictEqual(bLiteAux.payload.generationConfig.temperature, 0.35, "3.5-flash-lite with MINIMAL thinking (isAux) keeps temperature");

    const ctxAuto = loadSandbox({ main_thinking_level: "auto" }, {});
    ctxAuto.load("llm.js");
    const bLiteMin = ctxAuto.llmBuildBody("gemini-3.5-flash-lite", "s", "t", { temperature: 0.35 });
    assert.strictEqual(bLiteMin.payload.generationConfig.thinkingConfig.thinkingLevel, "MINIMAL");
    assert.strictEqual(bLiteMin.payload.generationConfig.temperature, 0.35, "auto mode (MINIMAL) keeps temperature");
    return "Gemini 3.x thinking temperature guard OK";
});

test("56. v55: Anti-repetition dedups consecutive sentences/lines & repairs duplicated-syllable names safely", () => {
    const ctx = loadSandbox(
        { api_key_lines: "k1", enable_deepseek: "false", use_context_bridge: "false", deepseek_memory_interval: "0", use_translation_memory: "true" },
        {},
        () => ({
            ok: true,
            status: 200,
            text: () => JSON.stringify({
                candidates: [{
                    finishReason: "STOP",
                    content: {
                        parts: [{
                            text: "Lâm Lâm cau mày nhìn về phía cánh cửa sắt. Lâm Lâm cau mày nhìn về phía cánh cửa sắt.\n\n“Không! Không!”\n\nHắn bước nhanh qua hành lang tối đen như mực.\nHắn bước nhanh qua hành lang tối đen như mực."
                        }]
                    }
                }]
            })
        }),
        {
            localBook: {
                getInfo: () => ({ id: "b_v55", lastReadChapterIndex: 1 }),
                getNames: () => ({ "林御": "Lâm Ngự" }),
                getQtNames: () => ({}),
                getQtVietPhrases: () => ({})
            }
        }
    );
    ctx.load("translate.js");
    const res = ctx.execute("林御皱眉看向铁门。\n“不！不！”\n他快步穿过漆黑的走廊。", "zh", "vi", "chapterContent", "gemini-3.5-flash-lite", "vo-han-luu");
    assert.strictEqual(res.ok, true);
    assert.strictEqual(
        res.data,
        "Lâm Ngự cau mày nhìn về phía cánh cửa sắt.\n\n“Không! Không!”\n\nHắn bước nhanh qua hành lang tối đen như mực."
    );

    // Safety guard: do NOT touch Lâm Lâm if original contains 林林 or another Lâm-surnamed character appears in chapter
    const safeOrig = ctx.repairDuplicatedSyllableNames("Lâm Lâm cười nói.", "林林笑着说，林御点头。", "", { "林御": "Lâm Ngự" });
    assert.strictEqual(safeOrig, "Lâm Lâm cười nói.");
    const safeAmbiguous = ctx.repairDuplicatedSyllableNames("Lâm Lâm cười nói.", "林御和林风来了。", "", { "林御": "Lâm Ngự", "林风": "Lâm Phong" });
    assert.strictEqual(safeAmbiguous, "Lâm Lâm cười nói.");
    return "Sentence/line dedup + safe duplicated-syllable name repair OK";
});

test("57. v56: Multi-layer anti-repetition (short, near-dup, ABAB, cross-line, intra-clause, context echo) + safety guards", () => {
    const ctx = loadSandbox({}, {});
    ctx.load("translate.js");

    // 1. Short sentence dedup
    assert.strictEqual(
        ctx.dedupConsecutiveRepetitions("Hắn khẽ gật đầu. Hắn khẽ gật đầu.", ""),
        "Hắn khẽ gật đầu."
    );
    // 2. Near-duplicate sentence dedup
    assert.strictEqual(
        ctx.dedupConsecutiveRepetitions(
            "Hắn chậm rãi bước về phía cánh cửa sắt ở cuối hành lang. Hắn bước chậm rãi về phía cánh cửa sắt cuối hành lang.",
            ""
        ),
        "Hắn chậm rãi bước về phía cánh cửa sắt ở cuối hành lang."
    );
    // 3. ABAB pair dedup (dialogue + narration)
    assert.strictEqual(
        ctx.dedupConsecutiveRepetitions(
            "“Ngươi đừng qua đây!” Hắn lùi lại một bước. “Ngươi đừng qua đây!” Hắn lùi lại một bước.",
            ""
        ),
        "“Ngươi đừng qua đây!” Hắn lùi lại một bước."
    );
    // 4. Ellipsis sentence dedup & cross-line dedup
    assert.strictEqual(
        ctx.dedupConsecutiveRepetitions("Cánh cửa từ từ mở ra... Cánh cửa từ từ mở ra...", ""),
        "Cánh cửa từ từ mở ra..."
    );
    assert.strictEqual(
        ctx.dedupConsecutiveRepetitions("Đoạn một kết thúc ở đây.\nHắn quay đầu nhìn lại phía sau.\nHắn quay đầu nhìn lại phía sau.\nĐoạn hai tiếp tục.", ""),
        "Đoạn một kết thúc ở đây.\nHắn quay đầu nhìn lại phía sau.\nĐoạn hai tiếp tục."
    );
    // 5. Intra-sentence repeated clause
    assert.strictEqual(
        ctx.dedupConsecutiveRepetitions("Trong lòng hắn chấn động mạnh mẽ, trong lòng hắn chấn động mạnh mẽ, lập tức lùi về sau.", ""),
        "Trong lòng hắn chấn động mạnh mẽ, lập tức lùi về sau."
    );

    // 6. Safety guards: keep short exclamations, contrast pairs, different numbers, different names, and intentional source repeats
    assert.strictEqual(ctx.dedupConsecutiveRepetitions("“Không! Không!”\n“Chạy đi! Chạy đi!”", ""), "“Không! Không!”\n“Chạy đi! Chạy đi!”");
    const contrast = "Bên trái là bức tường đá lạnh lẽo. Bên phải là bức tường đá lạnh lẽo.";
    assert.strictEqual(ctx.dedupConsecutiveRepetitions(contrast, ""), contrast);
    const diffNums = "Hắn lấy ra 100 viên linh thạch từ trong túi trữ vật. Hắn lấy ra 200 viên linh thạch từ trong túi trữ vật.";
    assert.strictEqual(ctx.dedupConsecutiveRepetitions(diffNums, ""), diffNums);
    const diffNames = "Lâm Ngự bước nhanh về phía cánh cửa sắt. Lê Niệm bước nhanh về phía cánh cửa sắt.";
    assert.strictEqual(ctx.dedupConsecutiveRepetitions(diffNames, ""), diffNames);
    const origRepeat = "Hắn khẽ gật đầu, không nói gì. Hắn khẽ gật đầu, không nói gì.";
    assert.strictEqual(ctx.dedupConsecutiveRepetitions(origRepeat, "他微微点头，没有说话。他微微点头，没有说话。"), origRepeat);

    // 7. stripLeadingContextEcho removes echoed <previous_tail> unless qtDraft actually starts with it
    const bridge = "Cánh cửa sắt nặng nề đóng sầm lại sau lưng hắn.";
    assert.strictEqual(
        ctx.stripLeadingContextEcho("Cánh cửa sắt nặng nề đóng sầm lại sau lưng hắn.\nLâm Ngự bật đèn pin lên.", bridge, "Lâm Ngự bật đèn pin lên."),
        "Lâm Ngự bật đèn pin lên."
    );
    assert.strictEqual(
        ctx.stripLeadingContextEcho("Cánh cửa sắt nặng nề đóng sầm lại sau lưng hắn.\nLâm Ngự bật đèn pin lên.", bridge, "Cánh cửa sắt nặng nề đóng sầm lại sau lưng hắn."),
        "Cánh cửa sắt nặng nề đóng sầm lại sau lưng hắn.\nLâm Ngự bật đèn pin lên."
    );

    return "v56 multi-layer dedup + safety guards + context echo strip OK";
});

test("58. v57: 3.5-flash-lite dynamic timeout (34s LOW vs 24s MINIMAL), 90s lite circuit breaker & 12s lite sync cap", () => {
    const seenTimeouts = [];
    const ctxBal = loadSandbox(
        { api_key_lines: "k1", main_thinking_level: "balanced", free_tier_model_cascade: "true" },
        {},
        (_url, opts) => {
            seenTimeouts.push(opts.timeout);
            return {
                ok: true,
                status: 200,
                text: () => JSON.stringify({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: "OK" }] } }] })
            };
        }
    );
    ctxBal.load("llm.js");
    ctxBal.llmRequest(["k1"], ctxBal.llmBuildBody("gemini-3.5-flash-lite", "s", "t", {}), 45000);
    ctxBal.llmRequest(["k1"], ctxBal.llmBuildBody("gemini-4-hydrogen", "s", "t", {}), 45000);
    assert.strictEqual(seenTimeouts[0], 34000, "3.5-flash-lite with LOW thinking must get 34s cap");
    assert.strictEqual(seenTimeouts[1], 36000, "4-hydrogen with fallback uses 36s cap");

    const ctxMin = loadSandbox(
        { api_key_lines: "k1", main_thinking_level: "minimal", free_tier_model_cascade: "true" },
        {},
        (_url, opts) => {
            seenTimeouts.push(opts.timeout);
            return {
                ok: true,
                status: 200,
                text: () => JSON.stringify({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: "OK" }] } }] })
            };
        }
    );
    ctxMin.load("llm.js");
    ctxMin.llmRequest(["k1"], ctxMin.llmBuildBody("gemini-3.5-flash-lite", "s", "t", {}), 45000);
    assert.strictEqual(seenTimeouts[2], 24000, "3.5-flash-lite with MINIMAL thinking keeps 24s cap");

    // 90s lite circuit breaker on 503
    const store503 = {};
    const ctx503 = loadSandbox(
        { api_key_lines: "k1\nk2", free_tier_model_cascade: "false" },
        store503,
        () => ({ ok: false, status: 503, text: () => JSON.stringify({ error: { message: "overloaded" } }) })
    );
    ctx503.load("llm.js");
    const t0 = Date.now();
    ctx503.llmRequest(["k1", "k2"], ctx503.llmBuildBody("gemini-3.5-flash-lite", "s", "t", {}), 20000);
    const st503 = JSON.parse(store503.gemini_ft_state_v2);
    const liteUntil = st503.modelOverload["gemini-3.5-flash-lite"].until;
    assert.ok(liteUntil - t0 <= 95000 && liteUntil - t0 >= 80000, "flash-lite 503 cooldown must be ~90s");

    // 12s lite sync cap
    const syncTimeouts = [];
    const ctxSync = loadSandbox(
        { api_key_lines: "k1", deepseek_context_engine: "false", use_context_bridge: "true", context_sync_interval: "1", deepseek_memory_interval: "4" },
        { gemini_ctx_tick_v1_b1: "1" },
        (_url, opts) => {
            syncTimeouts.push(opts.timeout);
            return {
                ok: true,
                status: 200,
                text: () => JSON.stringify({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: '{"story_state":"[BỐI CẢNH] Đang ở phòng thí nghiệm rộng lớn."}' }] } }] })
            };
        }
    );
    ctxSync.load("llm.js");
    ctxSync.llmDeepSeekSyncContextAndMemory("b1", "orig", "trans", "tiếng Trung", "tiếng Việt", "", 25000, ["k1"], "gemini-3.5-flash-lite");
    assert.strictEqual(syncTimeouts[0], 12000, "lite story_state sync must be capped at 12s");

    return "34s/24s dynamic timeout + 90s lite CB + 12s lite sync cap OK";
});

test("59. v57: Lite Prompt Diet, frequency-prioritized glossary, leakCount=1 line patch & '..' sanitizer", () => {
    const promptsByModel = {};
    const longBridge = "Đoạn đầu rất dài để kiểm tra cắt gọn cho model lite. ".repeat(10) + "Câu cuối cùng của chương trước.";
    const ctx = loadSandbox(
        { api_key_lines: "k1", enable_deepseek: "false", use_context_bridge: "true", deepseek_memory_interval: "0", use_translation_memory: "true" },
        { gemini_ctx_bridge_v1_b_v57: longBridge },
        (_url, opts) => {
            const body = JSON.parse(opts.body);
            const sys = body.systemInstruction && body.systemInstruction.parts[0].text;
            const userTxt = body.contents[0].parts[0].text;
            if (userTxt.indexOf('"items"') >= 0) {
                return {
                    ok: true,
                    status: 200,
                    text: () => JSON.stringify({
                        candidates: [{
                            finishReason: "STOP",
                            content: { parts: [{ text: '{"items":[{"id":"1","translation":"Ta không biết."}]}' }] }
                        }]
                    })
                };
            }
            promptsByModel.main = sys;
            return {
                ok: true,
                status: 200,
                text: () => JSON.stringify({
                    candidates: [{
                        finishReason: "STOP",
                        content: { parts: [{ text: "Lâm Ngự bước vào.. phòng.\nTôi không biết.\nLê Niệm gật đầu." }] }
                    }]
                })
            };
        },
        {
            localBook: {
                getInfo: () => ({ id: "b_v57", lastReadChapterIndex: 1 }),
                getNames: () => ({}),
                getQtNames: () => ({ "次要": "Thứ Yếu", "林御": "Lâm Ngự" }),
                getQtVietPhrases: () => ({})
            }
        }
    );
    ctx.load("translate.js");
    const chapterText = "次要。\n林御，林御，林御，林御，林御。";
    const resLite = ctx.execute(chapterText, "zh", "vi", "chapterContent", "gemini-3.5-flash-lite", "vo-han-luu");
    const liteSys = promptsByModel.main;
    assert.strictEqual(resLite.ok, true);
    assert.ok(resLite.data.indexOf("Tôi") < 0 && resLite.data.indexOf("Ta không biết.") >= 0, "leakCount=1 must trigger line patch");
    assert.ok(resLite.data.indexOf("vào... phòng.") >= 0, "'..' must be normalized to '...'");
    assert.ok(liteSys.indexOf("Lâm Ngự") < liteSys.indexOf("Thứ Yếu"), "Higher-frequency term must appear first in glossary");

    const ctxHeavy = loadSandbox(
        { api_key_lines: "k1", enable_deepseek: "false", use_context_bridge: "true", deepseek_memory_interval: "0", use_translation_memory: "true" },
        { gemini_ctx_bridge_v1_b_v57: longBridge },
        (_url, opts) => {
            const body = JSON.parse(opts.body);
            promptsByModel.heavy = body.systemInstruction.parts[0].text;
            return {
                ok: true,
                status: 200,
                text: () => JSON.stringify({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: "Lâm Ngự gật đầu." }] } }] })
            };
        },
        { localBook: { getInfo: () => ({ id: "b_v57", lastReadChapterIndex: 1 }), getNames: () => ({}), getQtNames: () => ({}), getQtVietPhrases: () => ({}) } }
    );
    ctxHeavy.load("translate.js");
    ctxHeavy.execute("林御点头。", "zh", "vi", "chapterContent", "gemini-4-hydrogen", "vo-han-luu");
    assert.ok(liteSys.length < promptsByModel.heavy.length, "Lite Prompt Diet must produce shorter systemInstruction than 4-hydrogen");

    return "Lite Prompt Diet + freq glossary + leakCount=1 patch + '..' sanitizer OK";
});

test("60. v58: gemini-helium registration, normalization, thinkingLevel, temp omission, 42s cap & cascade", () => {
    const ctxModel = loadSandbox({}, {});
    ctxModel.load("model.js");
    const modelsRes = ctxModel.execute();
    assert.strictEqual(modelsRes.ok, true);
    const heliumEntry = modelsRes.data.find((m) => m.id === "gemini-helium");
    assert.ok(heliumEntry, "model.js must register gemini-helium");
    assert.ok(heliumEntry.name && heliumEntry.description, "gemini-helium must have Vietnamese name and description");

    const ctxBal = loadSandbox({ main_thinking_level: "balanced", free_tier_model_cascade: "true" }, {});
    ctxBal.load("llm.js");
    assert.strictEqual(ctxBal.llmNormalizeModel("gemini-helium"), "gemini-helium");
    const bBal = ctxBal.llmBuildBody("gemini-helium", "sys", "txt", { temperature: 0.35 });
    assert.strictEqual(bBal.payload.generationConfig.thinkingConfig.thinkingLevel, "MINIMAL", "balanced: helium uses MINIMAL");
    assert.strictEqual(bBal.payload.generationConfig.temperature, undefined, "helium must omit temperature");
    const bAux = ctxBal.llmBuildBody("gemini-helium", "sys", "txt", { isAux: true, temperature: 0.35 });
    assert.strictEqual(bAux.payload.generationConfig.thinkingConfig.thinkingLevel, "MINIMAL", "isAux: helium uses MINIMAL");

    const ctxAuto = loadSandbox({ main_thinking_level: "auto" }, {});
    ctxAuto.load("llm.js");
    assert.strictEqual(ctxAuto.llmBuildBody("gemini-helium", "s", "t", { temperature: 0.35 }).payload.generationConfig.thinkingConfig.thinkingLevel, "LOW");

    const ctxMed = loadSandbox({ main_thinking_level: "medium" }, {});
    ctxMed.load("llm.js");
    const bMed = ctxMed.llmBuildBody("gemini-helium", "s", "t", { temperature: 0.35 });
    assert.strictEqual(bMed.payload.generationConfig.thinkingConfig.thinkingLevel, "MEDIUM");
    assert.strictEqual(bMed.payload.generationConfig.temperature, undefined);

    // 42s heavy timeout cap + cascade to gemini-4-hydrogen on 504 overload
    let now = 1700000000000;
    const RealDate = Date;
    function FakeDate(ms) { return new RealDate(ms === undefined ? now : ms); }
    FakeDate.now = () => now;
    const called = [];
    const seenTimeouts = [];
    const ctxCasc = loadSandbox(
        { free_tier_model_cascade: "true", sequential_key_order: "true" },
        {},
        (url, opts) => {
            const m = url.match(/\/models\/([^:]+):generateContent/)[1];
            called.push(m);
            seenTimeouts.push(opts.timeout);
            if (m === "gemini-helium") {
                now += 30000;
                return { ok: false, status: 504, text: () => "" };
            }
            now += 3000;
            return { ok: true, status: 200, text: () => JSON.stringify({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: "OK" }] } }] }) };
        },
        { Date: FakeDate }
    );
    ctxCasc.load("llm.js");
    const keys = ["AIzaH_1", "AIzaH_2"];
    const r1 = ctxCasc.llmRequest(keys, ctxCasc.llmBuildBody("gemini-helium", "s", "t", {}), 55000);
    const r2 = ctxCasc.llmRequest(keys, ctxCasc.llmBuildBody("gemini-helium", "s", "t", {}), 55000);
    const r3 = ctxCasc.llmRequest(keys, ctxCasc.llmBuildBody("gemini-helium", "s", "t", {}), 55000);
    assert.strictEqual(r1.error, "");
    assert.strictEqual(r2.error, "");
    assert.strictEqual(r3.error, "");
    assert.strictEqual(seenTimeouts[0], 36000, "gemini-helium with fallback must get 36s heavy timeout cap");
    assert.deepStrictEqual(called, ["gemini-helium", "gemini-3.5-flash-lite", "gemini-helium", "gemini-3.5-flash-lite", "gemini-4-hydrogen"]);
    return "gemini-helium registered, MINIMAL/LOW/MEDIUM thinking, 42s cap & cascade OK";
});

test("61. v58: zh-CN vs zh-TW explicit Simplified/Traditional labels & auto variant detection", () => {
    const ctxLang = loadSandbox({}, {});
    ctxLang.load("language.js");
    const langRes = ctxLang.execute();
    assert.strictEqual(langRes.ok, true);
    const zhCN = langRes.data.find((x) => x.id === "zh-CN");
    const zhTW = langRes.data.find((x) => x.id === "zh-TW");
    assert.ok(zhCN && zhCN.name === "Tiếng Trung (Giản thể)", "zh-CN must have explicit Simplified label");
    assert.ok(zhTW && zhTW.name === "Tiếng Trung (Phồn thể)", "zh-TW must have explicit Traditional label");

    const ctxP = loadSandbox({}, {});
    ctxP.load("prompts.js");
    assert.strictEqual(ctxP.translationLanguageName("zh-CN"), "Tiếng Trung (Giản thể) [zh-CN]");
    assert.strictEqual(ctxP.translationLanguageName("zh-TW"), "Tiếng Trung (Phồn thể) [zh-TW]");
    assert.strictEqual(ctxP.translationLanguageName("zh-Hans"), "Tiếng Trung (Giản thể) [zh-Hans]");
    assert.strictEqual(ctxP.translationLanguageName("zh-Hant"), "Tiếng Trung (Phồn thể) [zh-Hant]");
    assert.strictEqual(ctxP.translationLanguageName("zh"), "Tiếng Trung (zh)");
    assert.strictEqual(ctxP.translationLanguageName("en"), "tiếng Anh (en)");

    assert.strictEqual(ctxP.translationDetectLanguage("林御学长，这间屋子里确实有点问题！"), "zh-CN");
    assert.strictEqual(ctxP.translationDetectLanguage("林御學長，這間屋子裡確實有點問題！"), "zh-TW");
    assert.strictEqual(ctxP.translationDetectLanguage("林御"), "zh");

    // translationDefaultSystemPrompt() must remain intact for custom-prompt detection
    const defPrompt = ctxP.translationDefaultSystemPrompt();
    assert.ok(defPrompt.indexOf("Bạn là biên tập viên kiêm dịch giả văn học chuyên nghiệp.") === 0);
    assert.ok(defPrompt.indexOf("{source_language}") >= 0);
    return "zh-CN/zh-TW labels + variant detection + default prompt intact OK";
});

test("62. v58: 3.5-flash-lite dictionary noun lock, Ng# corrupted-word & diacritic repair + negative safety guards", () => {
    // 1. QT-Polish dictionary lock & correction rules for qtNames
    const ctxQt = loadSandbox(
        { qt_polish_mode: "true", use_translation_memory: "true" },
        {},
        null,
        {
            localBook: {
                getInfo: () => ({ id: "b_v58", lastReadChapterIndex: 1 }),
                getNames: () => ({}),
                getQtNames: () => ({ "林御": "Lâm Ngự", "神偷": "Thần Thâu" }),
                getQtVietPhrases: () => ({})
            },
            Qt: {
                translate: (src) => ({ translateText: src === "神偷" ? "Thần Túy" : "" })
            }
        }
    );
    ctxQt.load("translate.js");
    const memQt = ctxQt.loadTranslationMemory("林御遇到了神偷。", "zh-CN", "vi", "chapterContent");
    assert.ok(memQt.compactPrompt.indexOf("林御=Lâm Ngự") >= 0, "compactPrompt must populate from qtNames even if lines is empty");
    const polishPrompt = ctxQt.buildQtPolishMemoryPrompt(memQt, "lâm ngự gặp Thần Túy ở hành lang.");
    assert.ok(polishPrompt.indexOf("lâm ngự => Lâm Ngự") >= 0, "Must emit case-fix rule for qtNames");
    assert.ok(polishPrompt.indexOf("Thần Túy (gốc: 神偷) => Thần Thâu") >= 0, "Must emit correction rule when QT disagrees with qtNames");

    // 2. End-to-end 3.5-flash-lite corrupted token (Ng#, hắ#n, ngư$i) + diacritic-mangled locked name (Lâm Ngũ -> Lâm Ngự)
    let capturedSys = "";
    const ctxLite = loadSandbox(
        { api_key_lines: "k1", enable_deepseek: "false", use_context_bridge: "false", deepseek_memory_interval: "0", use_translation_memory: "true", qt_polish_mode: "false" },
        {},
        (_url, opts) => {
            capturedSys = JSON.parse(opts.body).systemInstruction.parts[0].text;
            return {
                ok: true,
                status: 200,
                text: () => JSON.stringify({
                    candidates: [{
                        finishReason: "STOP",
                        content: {
                            parts: [{
                                text: "Lâm Ng# nhìn hắ#n rồi hỏi ngư$i: “Lâm Ngũ không sợ sao?”\nNg#ự khẽ cười."
                            }]
                        }
                    }]
                })
            };
        },
        {
            localBook: {
                getInfo: () => ({ id: "b_v58_e2e", lastReadChapterIndex: 1 }),
                getNames: () => ({ "林御": "Lâm Ngự" }),
                getQtNames: () => ({}),
                getQtVietPhrases: () => ({})
            },
            Qt: {
                translate: () => ({ translateText: "Lâm Ngự nhìn hắn rồi hỏi ngươi: Lâm Ngự không sợ sao?" })
            }
        }
    );
    ctxLite.load("translate.js");
    const resLite = ctxLite.execute("林御看着他问你：“林御不怕吗？”", "zh-CN", "vi", "chapterContent", "gemini-3.5-flash-lite", "vo-han-luu");
    assert.strictEqual(resLite.ok, true);
    assert.ok(resLite.data.indexOf("Lâm Ngự nhìn hắn rồi hỏi ngươi:") >= 0, "Must repair Lâm Ng#, hắ#n, ngư$i");
    assert.ok(resLite.data.indexOf("“Lâm Ngự không sợ sao?”") >= 0, "Must repair diacritic-mangled Lâm Ngũ -> Lâm Ngự");
    assert.ok(resLite.data.indexOf("Ngự khẽ cười.") >= 0, "Must repair mid-word Ng#ự -> Ngự");
    assert.ok(capturedSys.lastIndexOf("<hard_pronoun_lock>") > capturedSys.lastIndexOf("<glossary>"), "<hard_pronoun_lock> must stay last");

    // 3. Negative safety guards: URLs, HTML tags/entities, emails, **, s*x, #1, @user, C#, A&B, HP_MAX, brackets untouched
    const safeSample = "Xem https://example.com/a#b?x=1&y=2 và www.test.vn/path_1 hoặc mail_box@test.com <span class=\"a_b\">&nbsp;&#39;</span>.\n" +
        "【Thông báo #1】 [Hệ thống] dùng C#, A&B, HP_MAX, #tag, @admin, ** và s*x.";
    const repairedSafe = ctxLite.repairCorruptedVietnameseTokens(safeSample, "原文含 * 与 #1", "", { bookLocked: { "林御": "Lâm Ngự" } });
    assert.strictEqual(repairedSafe, safeSample, "Negative safety tokens must remain 100% untouched");
    return "QT-Polish noun lock + Ng#/diacritic repair + negative safety guards OK";
});

// 63. Multi-key Gemini 401/403 dead-key skip, allCooling anti-false-RPD, response.header retry-after & llmParseApiKeys
tests.push({
    name: "63. Multi-key Gemini 401/403 skip, allCooling anti-false-RPD, retry-after header & key parser",
    fn: () => {
        const keyCalls = [];
        const ctx = loadSandbox(
            {
                api_key_lines: "\uFEFF# comment\n// another\nacc1: AIzaKeyDead0001 # note\n\"AIzaKeyGood0002\",\n\u200B",
                free_tier_model_cascade: "false"
            },
            {},
            (url, opts) => {
                const k = opts.headers["x-goog-api-key"];
                keyCalls.push(k);
                if (k === "AIzaKeyDead0001") {
                    return { ok: false, status: 403, text: () => JSON.stringify({ error: { message: "API_KEY_INVALID" } }) };
                }
                return { ok: true, status: 200, text: () => JSON.stringify({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: "OK" }] } }] }) };
            }
        );
        ctx.load("llm.js");
        const parsedKeys = ctx.llmParseApiKeys("\uFEFF# c1\n// c2\nacc1: AIzaKeyDead0001 # note\n\"AIzaKeyGood0002\",\n\u200B");
        assert.strictEqual(JSON.stringify(parsedKeys), JSON.stringify(["AIzaKeyDead0001", "AIzaKeyGood0002"]), "llmParseApiKeys must strip BOM, ZWSP, comments, labels & quotes");

        const r1 = ctx.llmRequest(parsedKeys, ctx.llmBuildBody("gemini-3.5-flash-lite", "sys", "hi", {}), 30000);
        assert.strictEqual(r1.text, "OK");
        assert.strictEqual(JSON.stringify(keyCalls), JSON.stringify(["AIzaKeyDead0001", "AIzaKeyGood0002"]));

        keyCalls.length = 0;
        const r2 = ctx.llmRequest(parsedKeys, ctx.llmBuildBody("gemini-3.5-flash-lite", "sys", "hi", {}), 30000);
        assert.strictEqual(r2.text, "OK");
        assert.strictEqual(JSON.stringify(keyCalls), JSON.stringify(["AIzaKeyGood0002"]), "Dead key must be skipped on next call");

        const delayMs = ctx.llmParseRetryDelayMs({ header: (h) => (h.toLowerCase() === "retry-after" ? "42" : "") }, "", 62000);
        assert.strictEqual(delayMs, 42000, "Must read vBook native response.header('retry-after')");

        // allCooling > 5s on last model must not probe and escalate rpmStreak to rpd
        const ctxCool = loadSandbox(
            { api_key_lines: "AIzaCool0000001", free_tier_model_cascade: "false" },
            {},
            () => { throw new Error("Should not hit network when allCooling > 5s"); }
        );
        ctxCool.load("llm.js");
        const st = ctxCool.llmLoadState();
        const now = Date.now();
        const fp = ctxCool.llmKeyFingerprint("AIzaCool0000001");
        const bKey = ctxCool.llmBucketKey(fp, "gemini-3.5-flash-lite");
        st.buckets[bKey] = { ts: [now - 1000], lastAt: now - 1000, coolUntil: now + 30000, coolReason: "rpm", rpmStreak: 1, rpmStreakAt: now - 1000 };
        ctxCool.llmSaveState(st);
        const rCool = ctxCool.llmRequest(["AIzaCool0000001"], ctxCool.llmBuildBody("gemini-3.5-flash-lite", "sys", "hi", {}), 30000);
        assert.ok(rCool.error && rCool.error.length > 0, "Expected rate-limit error, got: " + rCool.error);
        const stAfter = ctxCool.llmLoadState();
        assert.ok(!stAfter.buckets[bKey] || stAfter.buckets[bKey].coolReason === "rpm", "Must not escalate to RPD");
        return "401/403 skip, key parser, retry-after header & anti-false-RPD OK";
    }
});

// 64. HTML gateway, partial SAFETY/MAX_TOKENS rescue, Cloudflare 524, truncated rescue block & DS 400 thinking
tests.push({
    name: "64. HTML gateway, partial SAFETY, Cloudflare 524, truncated DS rescue block & DS 400 thinking",
    fn: () => {
        let dsModels = [];
        let dsAttempt = 0;
        const ctx = loadSandbox(
            {
                api_key_lines: "AIzaGemKey00001",
                deepseek_api_key_lines: "sk-ds-key-0001",
                deepseek_rescue_fallback: "true",
                deepseek_rescue_model: "deepseek-v4-pro",
                deepseek_model: "deepseek-flash",
                free_tier_model_cascade: "false"
            },
            {},
            (url, opts) => {
                if (url.indexOf("generativelanguage") >= 0) {
                    return { ok: true, status: 200, text: () => "<!DOCTYPE html><html><body>502 Bad Gateway</body></html>" };
                }
                const body = JSON.parse(opts.body);
                dsModels.push(body.model);
                dsAttempt++;
                if (dsAttempt === 1) {
                    return { ok: false, status: 400, text: () => JSON.stringify({ error: { message: "thinking is unsupported" } }) };
                }
                return { ok: true, status: 200, text: () => JSON.stringify({ choices: [{ finish_reason: "stop", message: { content: "Bản dịch cứu hộ đầy đủ và mượt mà." } }] }) };
            }
        );
        ctx.load("translate.js");
        const resHtml = ctx.requestTranslation(["AIzaGemKey00001"], "gemini-3.5-flash-lite", "sys", "原文很短", 0.2, 4096, "b1", "zh-CN", "vi", "chapterContent", 30000, "原文很短", Date.now() + 85000);
        assert.strictEqual(resHtml.error, "");
        assert.strictEqual(resHtml.text, "Bản dịch cứu hộ đầy đủ và mượt mà.");
        assert.strictEqual(JSON.stringify(dsModels), JSON.stringify(["deepseek-v4-pro", "deepseek-v4-pro"]), "DS 400 thinking retry must keep dsModel");

        // Partial text with SAFETY finishReason must be treated as error
        const parsedSafety = ctx.llmExtractGeminiOutput({
            candidates: [{ finishReason: "SAFETY", content: { parts: [{ text: "Đoạn đầu chưa xong..." }] } }]
        });
        assert.strictEqual(parsedSafety.text, "");
        assert.ok(parsedSafety.error.indexOf("SAFETY") >= 0);

        // Cloudflare 524 classified as server & triggers DeepSeek rescue
        const cls524 = ctx.llmClassifyError(524, "Cloudflare 524 A Timeout Occurred", null, Date.now());
        assert.strictEqual(cls524.kind, "server");
        assert.strictEqual(cls524.rotate, true);
        assert.strictEqual(ctx.llmShouldDeepSeekRescue("Gemini HTTP 524 (10s)", ""), true);

        // Truncated DeepSeek rescue must be blocked by detectChapterTruncation
        const longOrig = new Array(60).join("这是一段很长的中文原文内容，用来测试截断检测。\n");
        const ctxTrunc = loadSandbox(
            { api_key_lines: "AIzaGemKey00001", deepseek_api_key_lines: "sk-ds-key-0001", deepseek_rescue_fallback: "true", free_tier_model_cascade: "false" },
            {},
            (url) => {
                if (url.indexOf("generativelanguage") >= 0) {
                    return { ok: true, status: 200, text: () => JSON.stringify({ candidates: [{ finishReason: "MAX_TOKENS", content: { parts: [{ text: "Ngắn" }] } }] }) };
                }
                return { ok: true, status: 200, text: () => JSON.stringify({ choices: [{ finish_reason: "stop", message: { content: "Bản dịch quá ngắn bị cụt." } }] }) };
            }
        );
        ctxTrunc.load("translate.js");
        const resTrunc = ctxTrunc.requestTranslation(["AIzaGemKey00001"], "gemini-3.5-flash-lite", "sys", longOrig, 0.2, 4096, "b1", "zh-CN", "vi", "chapterContent", 30000, longOrig, Date.now() + 85000);
        assert.ok(resTrunc.error && resTrunc.error.length > 0, "Truncated DeepSeek rescue must not succeed");
        return "HTML gateway, partial SAFETY, 524, truncated rescue block & DS 400 thinking OK";
    }
});

// 65. [RETRY] repair/strip, non-empty Response.success guard & context_bridge protection
tests.push({
    name: "65. [RETRY] repair/strip, non-empty Response.success guard & context_bridge protection",
    fn: () => {
        const store65 = {};
        const ctx = loadSandbox(
            { api_key_lines: "AIzaGemKey00001", use_context_bridge: "true" },
            store65,
            (url, opts) => {
                const body = JSON.parse(opts.body);
                const userTxt = body.contents[0].parts[0].text;
                if (userTxt.indexOf("items") >= 0) {
                    return { ok: true, status: 200, text: () => JSON.stringify({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: '{"items":[{"id":"1","translation":"Dòng hai đã vá."}]}' }] } }] }) };
                }
                return { ok: true, status: 200, text: () => JSON.stringify({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: "Dòng một.\n[RETRY]\nDòng ba." }] } }] }) };
            }
        );
        ctx.load("translate.js");
        store65[ctx.LLM_CONTEXT_BRIDGE_PREFIX + "book_test"] = "Cầu nối chương trước rất tốt và đầy đủ nội dung.";
        const res = ctx.execute("第一行。\n第二行。\n第三行。", "zh-CN", "vi", "chapterContent", "gemini-3.5-flash-lite", "tu-nhien");
        assert.strictEqual(res.ok, true);
        assert.ok(res.data.indexOf("[RETRY]") < 0, "[RETRY] must never leak");
        assert.ok(res.data.indexOf("Dòng hai đã vá.") >= 0);
        // Short output (<250 chars) must NOT overwrite existing context_bridge
        assert.strictEqual(store65[ctx.LLM_CONTEXT_BRIDGE_PREFIX + "book_test"], "Cầu nối chương trước rất tốt và đầy đủ nội dung.");

        // Output that becomes empty after sanitizing (e.g. standalone '---' markdown rule) must return Response.error, never Response.success("")
        const ctxEmpty = loadSandbox(
            { api_key_lines: "AIzaGemKey00001" },
            {},
            () => ({ ok: true, status: 200, text: () => JSON.stringify({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: "---" }] } }] }) })
        );
        ctxEmpty.load("translate.js");
        const resEmpty = ctxEmpty.execute("第一行。", "zh-CN", "vi", "chapterContent", "gemini-3.5-flash-lite", "tu-nhien");
        assert.strictEqual(resEmpty.ok, false, "Empty post-processed output must return Response.error");
        return "[RETRY] repair, non-empty guard & context_bridge protection OK";
    }
});

// 66. TOC [L0] alignment, <prose_examples>/<raw_chinese> strip, Rhino Java Map/String & baidu.js safety
tests.push({
    name: "66. TOC [L0] alignment, wrapper strip, Rhino Java Map/String & baidu.js safety",
    fn: () => {
        const ctx = loadSandbox(
            { api_key_lines: "AIzaGemKey00001" },
            {},
            () => ({
                ok: true,
                status: 200,
                text: () => JSON.stringify({
                    candidates: [{
                        finishReason: "STOP",
                        content: { parts: [{ text: "<prose_examples>ex</prose_examples>\n<raw_chinese>line1\nline2</raw_chinese>\n[L0] Chương 1\n[L1] Chương 1" }] }
                    }]
                })
            })
        );
        ctx.load("translate.js");
        const tocRes = ctx.execute("第一章\n第二章", "zh-CN", "vi", "tableOfContent", "gemini-3.5-flash-lite", "tu-nhien");
        assert.strictEqual(tocRes.ok, true);
        assert.strictEqual(tocRes.data.split("\n").length, 2, "TOC line count must be preserved");
        assert.ok(tocRes.data.indexOf("prose_examples") < 0 && tocRes.data.indexOf("raw_chinese") < 0);

        // Rhino Java Map (no hasOwnProperty) & boxed String coercion
        const javaMap = Object.create(null);
        javaMap["林御"] = { toString: () => "Lâm Ngự" };
        const plain = ctx.copyPlainMap(javaMap);
        assert.strictEqual(typeof plain["林御"], "string");
        assert.strictEqual(plain["林御"], "Lâm Ngự");

        ctx.load("analyze-memory.js");
        assert.strictEqual(ctx.analysisChapterTitle("Chương 1: Khởi đầu", 1), "Chương 1: Khởi đầu");
        const javaTitleMap = Object.create(null);
        javaTitleMap.name = "Chương 2: Tiếp diễn";
        assert.strictEqual(ctx.analysisChapterTitle(javaTitleMap, 2), "Chương 2: Tiếp diễn");

        // baidu.js null / throwing response.ok safety
        const ctxBaidu = loadSandbox(
            {},
            {},
            () => ({ get ok() { throw new Error("lazy socket error"); } })
        );
        ctxBaidu.load("baidu.js");
        assert.strictEqual(ctxBaidu.baiduDetectLanguage("你好"), "", "baiduDetectLanguage must not throw on lazy .ok");
        return "TOC alignment, wrapper strip, Rhino Map/String & baidu.js safety OK";
    }
});

// 67. Cross-paragraph non-adjacent A -> B -> A dedup (Ch. 946) + negative guards
tests.push({
    name: "67. Cross-paragraph non-adjacent A -> B -> A dedup (Ch. 946) & negative guards",
    fn: () => {
        const ctx = loadSandbox({}, {});
        ctx.load("translate.js");

        // 67a: Exact Ch. 946 screenshot case (A in paragraph 3, B + A + C in paragraph 4)
        const sentA = "Dù sao, cường độ 【Phó bản】 mà Tứ Nguyệt trải qua, đều là cường độ “Nhị Giai” bình thường.";
        const sentB = "Cho dù bản thân đã thể hiện thực lực, nàng cũng sẽ không suy diễn mọi điềm báo theo hướng “khả năng tồi tệ nhất”.";
        const sentC = "Nhưng Lâm Ngự biết rõ 【Phó bản】 bản thân tham gia kỳ lạ nhường nào.";
        const origCh946 = "毕竟，四月所经历的【副本】强度、都是正常『二阶』的强度。\n即使自己展露了实力，她也不会把这个【副本】之中遇到的每一个征兆都向着“最坏的可能性”上去考虑。\n但是林御清楚自己参与的【副本】有离奇。";
        const deduped946 = ctx.dedupConsecutiveRepetitions(sentA + "\n" + sentB + " " + sentA + " " + sentC, origCh946);
        assert.strictEqual(deduped946.split(sentA).length - 1, 1, "Must remove cross-paragraph A -> B -> A duplicate");
        assert.ok(deduped946.indexOf(sentB) >= 0 && deduped946.indexOf(sentC) >= 0, "Must keep B and C");

        // 67b: Non-adjacent [A, B, A] inside a single paragraph
        const singlePara = sentA + " " + sentB + " " + sentA;
        const dedupedSingle = ctx.dedupConsecutiveRepetitions(singlePara, origCh946);
        assert.strictEqual(dedupedSingle.split(sentA).length - 1, 1, "Must remove intra-paragraph A -> B -> A duplicate");

        // 67c: Negative guards — short dialogue repeat & intentional Chinese original repeat
        const shortDialog = "“Không thể nào!”\nHắn bước tới một bước.\n“Không thể nào!”";
        assert.strictEqual(ctx.dedupConsecutiveRepetitions(shortDialog, "“不可能！”\n他走了一步。\n“不可能！”"), shortDialog, "Short dialogue repeat must stay");

        const origIntentional = "这是一段故意重复的长句子，用来表达人物内心的执念。\n中间隔着另一句完全不同的话。\n这是一段故意重复的长句子，用来表达人物内心的执念。";
        const viIntentional = "Đây là một câu dài cố ý lặp lại để thể hiện chấp niệm trong lòng nhân vật.\nỞ giữa xen vào một câu hoàn toàn khác.\nĐây là một câu dài cố ý lặp lại để thể hiện chấp niệm trong lòng nhân vật.";
        assert.strictEqual(ctx.dedupConsecutiveRepetitions(viIntentional, origIntentional), viIntentional, "Intentional original repeat must stay");

        return "Cross-paragraph A->B->A dedup + intra-para + negative guards OK";
    }
});

// 68. v61: 2-hit 504 circuit breaker (1st hit no-lock), 2m cooldown, 503 domino guard & status-check 503/504 labels
tests.push({
    name: "68. v61: 2-hit 504 circuit breaker, 2m cooldown, 503 domino guard & status-check labels",
    fn: () => {
        const store = {};
        const modelsCalled = [];
        const ctx = loadSandbox(
            {
                api_key_lines: "AIzaKeyOne00001\nAIzaKeyTwo00002",
                free_tier_model_cascade: "true"
            },
            store,
            (url) => {
                const m = url.match(/models\/([^:]+):/);
                const modelId = m ? m[1] : "";
                modelsCalled.push(modelId);
                if (modelId === "gemini-helium") {
                    return { ok: false, status: 504, text: () => JSON.stringify({ error: { message: "504 timeout" } }) };
                }
                return { ok: true, status: 200, text: () => JSON.stringify({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: "OK" }] } }] }) };
            }
        );
        ctx.load("llm.js");

        // 1st 504 on gemini-helium: jumps to flash-lite for current chapter, but does NOT lock gemini-helium for key #2
        const r1 = ctx.llmRequest(["AIzaKeyOne00001", "AIzaKeyTwo00002"], ctx.llmBuildBody("gemini-helium", "sys", "hi", {}), 40000);
        assert.strictEqual(r1.text, "OK");
        assert.strictEqual(modelsCalled[0], "gemini-helium");
        assert.strictEqual(modelsCalled[1], "gemini-3.5-flash-lite");
        const st1 = JSON.parse(store.gemini_ft_state_v2);
        assert.strictEqual(st1.modelOverload["gemini-helium"].streak, 1);
        assert.ok(!st1.modelOverload["gemini-helium"].until, "1st 504 must not lock gemini-helium");

        // 2nd 504 on gemini-helium (next chapter / key #2): now locks gemini-helium for 2 minutes (120000ms) with reason "504"
        const r2 = ctx.llmRequest(["AIzaKeyOne00001", "AIzaKeyTwo00002"], ctx.llmBuildBody("gemini-helium", "sys", "hi", {}), 40000);
        assert.strictEqual(r2.text, "OK");
        const st2 = JSON.parse(store.gemini_ft_state_v2);
        assert.strictEqual(st2.modelOverload["gemini-helium"].reason, "504");
        const lockMs = st2.modelOverload["gemini-helium"].until - st2.modelOverload["gemini-helium"].streakAt;
        assert.strictEqual(lockMs, 120000, "Heavy 504 cooldown must be 2 minutes (120000ms)");

        // 503 domino guard + status-check 503/504 labels
        const store503 = {};
        const seq503 = [];
        const ctx503 = loadSandbox(
            { api_key_lines: "AIzaKeyOne00001\nAIzaKeyTwo00002", free_tier_model_cascade: "true" },
            store503,
            (url) => {
                const m = url.match(/models\/([^:]+):/);
                const modelId = m ? m[1] : "";
                seq503.push(modelId);
                if (modelId === "gemini-helium") {
                    return { ok: false, status: 503, text: () => JSON.stringify({ error: { message: "overloaded" } }) };
                }
                return { ok: true, status: 200, text: () => JSON.stringify({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: "OK-LITE" }] } }] }) };
            }
        );
        ctx503.load("llm.js");
        const st503 = ctx503.llmLoadState();
        const now503 = Date.now();
        st503.modelOverload = { "gemini-4-hydrogen": { streak: 2, streakAt: now503, until: now503 + 120000, reason: "504" } };
        ctx503.llmSaveState(st503);

        const r503 = ctx503.llmRequest(["AIzaKeyOne00001", "AIzaKeyTwo00002"], ctx503.llmBuildBody("gemini-helium", "sys", "hi", {}), 40000);
        assert.strictEqual(r503.text, "OK-LITE");
        assert.strictEqual(seq503[seq503.length - 1], "gemini-3.5-flash-lite", "503 domino guard must jump straight to flash-lite");
        assert.ok(seq503.indexOf("gemini-3.8-flash") < 0 && seq503.indexOf("gemini-3.6-flash") < 0, "Must skip other heavy models on 503 domino");

        ctx503.load("status-check.js");
        const statusRes = ctx503.execute();
        assert.strictEqual(statusRes.ok, true);
        assert.ok(statusRes.data.indexOf("gemini-4-hydrogen (504, còn ~") >= 0, "status-check must show 504 reason");
        assert.ok(statusRes.data.indexOf("gemini-helium (503, còn ~") >= 0, "status-check must show 503 reason");
        return "2-hit 504 CB, 2m cooldown, 503 domino guard & status-check labels OK";
    }
});

// 69. v62: Vietnamese kinship pronoun leaks (chị/em, anh/em, chú/cháu) on flash-lite huyen-huyen + benign compounds
tests.push({
    name: "69. v62: Kinship pronoun leak detection, benign compounds & flash-lite auto-patch",
    fn: () => {
        const store = {};
        let mainSys = "";
        const ctx = loadSandbox(
            { api_key_lines: "AIzaKeyOne00001", free_tier_model_cascade: "false" },
            store,
            (url, opts) => {
                const body = JSON.parse(opts.body);
                const userTxt = body.contents[0].parts[0].text;
                if (userTxt.indexOf('"items"') >= 0) {
                    return {
                        ok: true,
                        status: 200,
                        text: () => JSON.stringify({
                            candidates: [{
                                finishReason: "STOP",
                                content: { parts: [{ text: '{"items":[{"id":"1","translation":"“Cha yên tâm, ta sẽ không khiến ngươi thất vọng đâu.”"}]}' }] }
                            }]
                        })
                    };
                }
                mainSys = body.systemInstruction && body.systemInstruction.parts ? body.systemInstruction.parts[0].text : "";
                return {
                    ok: true,
                    status: 200,
                    text: () => JSON.stringify({
                        candidates: [{
                            finishReason: "STOP",
                            content: { parts: [{ text: "Hắn khẽ cúi đầu.\n“Chị yên tâm, em sẽ không khiến chị thất vọng đâu.”\nLâm Ngự bước đi." }] }
                        }]
                    })
                };
            }
        );
        ctx.load("translate.js");

        // 1. Detect kinship pronoun leaks
        assert.ok(ctx.countForbiddenVietnamesePronouns("“Chị đừng lo, em sẽ làm tốt mà.”") > 0);
        assert.ok(ctx.countForbiddenVietnamesePronouns("“Chị ơi, em không biết chuyện này.”") > 0);
        assert.ok(ctx.countForbiddenVietnamesePronouns("“Anh nói thật đi, em không tin đâu.”") > 0);
        assert.ok(ctx.countForbiddenVietnamesePronouns("“Cháu cảm ơn chú nhiều lắm.”") > 0);

        // 2. Zero false positives on legitimate Vietnamese compounds
        const benign = "Hắn là một vị anh hùng, nhưng vẫn phải chú ý bùa chú và chú thuật xung quanh. Hai chị em nhà họ Lâm cùng em gái và chị gái đều bác bỏ tin đồn, còn đám con cháu thì tự mình luyện công với bạn bè.";
        assert.strictEqual(ctx.countForbiddenVietnamesePronouns(benign), 0, "Benign compounds must have 0 leaks");

        // 3. Compact hard_pronoun_lock for flash-lite keeps kinship counter-example
        assert.ok(ctx.buildHardPronounLock(true).indexOf("“Cha, ta sẽ không khiến ngươi thất vọng đâu.”") >= 0);

        // 4. End-to-end execute() on gemini-3.5-flash-lite (huyen-huyen) auto-patches leaked chị/em line
        const res = ctx.execute("他微微低头。\n“爸，我不会让你失望的。”\n林御转身离开。", "zh-CN", "vi", "chapterContent", "gemini-3.5-flash-lite", "huyen-huyen");
        assert.strictEqual(res.ok, true);
        assert.ok(mainSys.indexOf("“Cha, ta sẽ không khiến ngươi thất vọng đâu.”") >= 0, "Lite prompt must include kinship example");
        assert.ok(res.data.indexOf("“Cha yên tâm, ta sẽ không khiến ngươi thất vọng đâu.”") >= 0, "Must auto-patch leaked chị/em line");
        return "Kinship leak detection, benign compounds & flash-lite auto-patch OK";
    }
});

// Helper to create an in-memory localDatabase mock for relationship_graph tests
function makeRelDb() {
    const tables = {};
    const getTbl = (b, t) => {
        const k = b + "::" + t;
        if (!tables[k]) tables[k] = {};
        return tables[k];
    };
    return {
        tables,
        count: (b, t) => Object.keys(getTbl(b, t)).length,
        list: (b, t, off, lim) => {
            const tbl = getTbl(b, t);
            return Object.keys(tbl).slice(off || 0, (off || 0) + (lim || 1000)).map((k) => ({ key: k, value: tbl[k] }));
        },
        get: (b, t, k) => {
            const tbl = getTbl(b, t);
            return k in tbl ? { key: k, value: tbl[k] } : null;
        },
        upsertAll: (b, t, rows) => {
            const tbl = getTbl(b, t);
            for (const r of rows) tbl[String(r.key)] = String(r.value);
            return rows.length;
        },
        clear: (b, t) => { delete tables[b + "::" + t]; return true; }
    };
}

// 70. v63: Timeline Guard (batch to ch.200, re-translate ch.100 without regressing ch.200 state/edges)
tests.push({
    name: "70. v63: Relationship Graph Timeline Guard (re-translating Ch. 100 protects Ch. 200)",
    fn: () => {
        const store = {};
        const db = makeRelDb();
        let capturedSys = "";
        const ctx = loadSandbox(
            { api_key_lines: "AIzaKeyOne00001", use_relationship_graph: "true", use_context_bridge: "true", free_tier_model_cascade: "false" },
            store,
            (url, opts) => {
                const body = JSON.parse(opts.body);
                capturedSys = body.systemInstruction && body.systemInstruction.parts ? body.systemInstruction.parts[0].text : "";
                return {
                    ok: true,
                    status: 200,
                    text: () => JSON.stringify({
                        candidates: [{
                            finishReason: "STOP",
                            content: {
                                parts: [{
                                    text: "Đây là bản dịch tiếng Việt đủ dài cho chương cũ để kiểm chứng cơ chế bảo vệ mốc chương. ".repeat(6) +
                                        "Lâm Ngự nhìn Lâm Kiến Quốc và Tứ Nguyệt khẽ gật đầu."
                                }]
                            }
                        }]
                    })
                };
            },
            { localDatabase: db }
        );
        ctx.load("translate.js");

        // Simulate state already at Ch. 200
        ctx.llmSaveMaxChapter("book_test", 200);
        store[ctx.LLM_STORY_STATE_PREFIX + "book_test"] = "[BỐI CẢNH] Đang ở phó bản chương 200.";
        store[ctx.LLM_CONTEXT_BRIDGE_PREFIX + "book_test"] = "Đoạn cuối chương 200 cực kỳ quan trọng.";
        ctx.llmMergeRelationshipItems("book_test", [
            { from: "Lâm Kiến Quốc", to: "Lâm Ngự", fromSrc: "林建国", toSrc: "林御", fromGender: "nam", toGender: "nam", relation: "cha - con", address: "gọi \"cha\"" },
            { from: "Tứ Nguyệt", to: "Lâm Ngự", fromSrc: "四月", toSrc: "林御", fromGender: "nữ", toGender: "nam", relation: "đồng minh sống chết", address: "ta - ngươi" }
        ], 180, false);

        assert.strictEqual(ctx.llmExtractChapterNumber("第100章 往事\n林御看着林建国。"), 100);
        assert.strictEqual(ctx.llmIsReTranslatingOldChapter("book_test", 100), true);

        // Re-translate Ch. 100 (old chapter < 200)
        const ch100 = "第100章 往事\n林御看着林建国与四月，心中微微一动。".repeat(3);
        const res = ctx.execute(ch100, "zh-CN", "vi", "chapterContent", "gemini-3.5-flash-lite", "huyen-huyen");
        assert.strictEqual(res.ok, true);

        // Must preserve Ch. 200 story_state, context_bridge & maxChapterSeen
        assert.strictEqual(store[ctx.LLM_STORY_STATE_PREFIX + "book_test"], "[BỐI CẢNH] Đang ở phó bản chương 200.");
        assert.strictEqual(store[ctx.LLM_CONTEXT_BRIDGE_PREFIX + "book_test"], "Đoạn cuối chương 200 cực kỳ quan trọng.");
        assert.strictEqual(ctx.llmLoadMaxChapter("book_test"), 200);

        // Must NOT inject Ch. 200 story_state or future dynamic edge (firstCh=180 > 100), while keeping immutable cha-con
        assert.ok(capturedSys.indexOf("<story_state>") < 0, "Old chapter re-translate must not inject Ch. 200 story_state");
        assert.ok(capturedSys.indexOf("cha - con") >= 0, "Must keep immutable kinship relation");
        assert.ok(capturedSys.indexOf("đồng minh sống chết") < 0, "Must hide future dynamic edge (firstCh=180 > 100)");

        // Attempting to overwrite Ch. 180 dynamic edge from Ch. 100 must be ignored
        ctx.llmMergeRelationshipItems("book_test", [
            { from: "Tứ Nguyệt", to: "Lâm Ngự", relation: "người lạ", address: "" }
        ], 100, true);
        const gAfter = ctx.llmLoadRelationshipGraph("book_test");
        assert.strictEqual(gAfter.edges["r:tứ nguyệt|lâm ngự"].rel, "đồng minh sống chết", "Old chapter must not regress newer edge");
        return "Timeline Guard protects Ch. 200 state/edges while aiding Ch. 100 OK";
    }
});

// 71. v63: Smart Quorum (hits >= 3) + Forward Dynamic Update + Poison Guard
tests.push({
    name: "71. v63: Smart Quorum self-healing, dynamic progression & Poison Guard",
    fn: () => {
        const store = {};
        const db = makeRelDb();
        const ctx = loadSandbox({ use_relationship_graph: "true" }, store, null, { localDatabase: db });
        ctx.load("llm.js");

        // Establish gender "nam" with hits = 3
        ctx.llmMergeRelationshipItems("book_test", [{ name: "Lâm Ngự", src: "林御", gender: "nam" }], 1, false);
        ctx.llmMergeRelationshipItems("book_test", [{ name: "Lâm Ngự", src: "林御", gender: "nam" }], 2, false);
        ctx.llmMergeRelationshipItems("book_test", [{ name: "Lâm Ngự", src: "林御", gender: "nam" }], 3, false);

        // 1 wrong guess must NOT flip hits=3 gender
        ctx.llmMergeRelationshipItems("book_test", [{ name: "Lâm Ngự", src: "林御", gender: "nữ" }], 4, false);
        assert.strictEqual(ctx.llmLoadRelationshipGraph("book_test").nodes["c:lâm ngự"].g, "nam", "1 wrong guess must not flip hits>=3");

        // 2nd consecutive agreeing sync self-heals
        ctx.llmMergeRelationshipItems("book_test", [{ name: "Lâm Ngự", src: "林御", gender: "nữ" }], 5, false);
        assert.strictEqual(ctx.llmLoadRelationshipGraph("book_test").nodes["c:lâm ngự"].g, "nữ", "2 consecutive syncs must self-heal");

        // Dynamic relation updates forward when curCh > lastCh
        ctx.llmMergeRelationshipItems("book_test", [{ from: "Trần An", to: "Lâm Ngự", relation: "kẻ thù", address: "chị - em" }], 10, false);
        let ed = ctx.llmLoadRelationshipGraph("book_test").edges["r:trần an|lâm ngự"];
        assert.strictEqual(ed.addr, "", "Poison Guard must reject forbidden 'chị - em' address");
        ctx.llmMergeRelationshipItems("book_test", [{ from: "Trần An", to: "Lâm Ngự", relation: "đồng minh", address: "gọi \"Lâm ca\"" }], 25, false);
        ed = ctx.llmLoadRelationshipGraph("book_test").edges["r:trần an|lâm ngự"];
        assert.strictEqual(ed.rel, "đồng minh", "Dynamic relation must progress forward");
        assert.strictEqual(ed.addr, "gọi \"Lâm ca\"");
        return "Smart Quorum + dynamic forward update + Poison Guard OK";
    }
});

// 72. v63: <relationships> filtering/cap/ordering/strip, status-check display & reset-context retention
tests.push({
    name: "72. v63: <relationships> filtering, <=650 cap, strip, status-check & reset-context",
    fn: () => {
        const store = {};
        const db = makeRelDb();
        const ctx = loadSandbox(
            { api_key_lines: "AIzaKeyOne00001", use_relationship_graph: "true", use_context_bridge: "true" },
            store,
            () => ({ ok: true, status: 200, text: () => JSON.stringify({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: "OK" }] } }] }) }),
            { localDatabase: db }
        );
        ctx.load("translate.js");

        ctx.llmMergeRelationshipItems("book_test", [
            { from: "Lâm Ngự", to: "Tô Dao", fromSrc: "林御", toSrc: "苏瑶", fromGender: "nam", toGender: "nữ", relation: "sư đồ", address: "gọi \"sư phụ\"" },
            { from: "Người Ngoài", to: "Khác Nữa", fromSrc: "路人甲", toSrc: "路人乙", fromGender: "nam", toGender: "nam", relation: "địch thủ", address: "" }
        ], 5, false);
        ctx.llmSaveMaxChapter("book_test", 12);

        const prompt = ctx.llmBuildRelationshipPrompt("book_test", "林御与苏瑶说话。", "Lâm Ngự nói chuyện với Tô Dao.", 12, false);
        assert.ok(prompt.indexOf("Lâm Ngự") >= 0 && prompt.indexOf("Tô Dao") >= 0);
        assert.ok(prompt.indexOf("Người Ngoài") < 0, "Must only include characters present in chapter");
        assert.ok(prompt.length <= 650, "<relationships> must stay <= 650 chars");

        const stripped = ctx.sanitizeTranslationOutput("<relationships>\n- Lâm Ngự\n</relationships>\nNội dung sạch.", "原文", "vi");
        assert.strictEqual(stripped, "Nội dung sạch.", "sanitizeTranslationOutput must strip <relationships>");

        ctx.load("status-check.js");
        const stRes = ctx.execute();
        assert.strictEqual(stRes.ok, true);
        assert.ok(stRes.data.indexOf("Sơ đồ quan hệ (BẬT): 4 nhân vật, 2 quan hệ (mốc ch.12)") >= 0, "status-check must display relationship graph stats");

        ctx.load("reset-context.js");
        const rsRes = ctx.execute();
        assert.strictEqual(rsRes.ok, true);
        assert.strictEqual(ctx.llmLoadMaxChapter("book_test"), 0, "reset-context must clear maxChapterSeen");
        assert.strictEqual(ctx.llmLoadRelationshipGraph("book_test").total, 6, "reset-context must preserve relationship_graph");
        return "<relationships> filter/cap/strip + status-check + reset-context OK";
    }
});

// 73. v64: Smart Aux Pool (1.3c) priority & failover + lite tier isolation + toggle OFF
tests.push({
    name: "73. v64: Smart Aux Pool (1.3c) priority, failover, lite isolation & toggle OFF",
    fn: () => {
        const store = {};
        const keys = ["AIzaS_1", "AIzaS_2"];
        const ctx = loadSandbox({ use_smart_aux_models: "true" }, store);
        ctx.load("llm.js");

        // 1. Default priority when translating with 3.5-flash-lite: helium first
        assert.strictEqual(ctx.llmPickAnalysisModel("gemini-3.5-flash-lite", keys, "smart"), "gemini-helium");
        // Lite tier stays on 3.1-flash-lite even with 1.3c ON
        assert.strictEqual(ctx.llmPickAnalysisModel("gemini-3.5-flash-lite", keys, "lite"), "gemini-3.1-flash-lite");

        // 2. When helium is overloaded, picks 3.8-flash
        const now = Date.now();
        const st = ctx.llmLoadState(now);
        st.modelOverload = { "gemini-helium": { streak: 2, streakAt: now, until: now + 120000, reason: "503" } };
        ctx.llmSaveState(st);
        assert.strictEqual(ctx.llmPickAnalysisModel("gemini-3.5-flash-lite", keys, "smart"), "gemini-3.8-flash");
        assert.strictEqual(ctx.llmPickUpgradeRetryModel("gemini-3.5-flash-lite", keys), "gemini-3.8-flash");

        // 3. When helium + 3.8 + 3.6 overloaded, picks 4-hydrogen
        st.modelOverload["gemini-3.8-flash"] = { streak: 2, streakAt: now, until: now + 120000, reason: "503" };
        st.modelOverload["gemini-3.6-flash"] = { streak: 2, streakAt: now, until: now + 120000, reason: "503" };
        ctx.llmSaveState(st);
        assert.strictEqual(ctx.llmPickAnalysisModel("gemini-3.5-flash-lite", keys, "smart"), "gemini-4-hydrogen");

        // 4. When all 4 heavy models overloaded, falls back to 3.1-flash-lite; upgrade retry returns ""
        st.modelOverload["gemini-4-hydrogen"] = { streak: 2, streakAt: now, until: now + 120000, reason: "504" };
        ctx.llmSaveState(st);
        assert.strictEqual(ctx.llmPickAnalysisModel("gemini-3.5-flash-lite", keys, "smart"), "gemini-3.1-flash-lite");
        assert.strictEqual(ctx.llmPickUpgradeRetryModel("gemini-3.5-flash-lite", keys), "");

        // 5. When 1.3c is OFF, smart falls back to 3.1-flash-lite
        const ctxOff = loadSandbox({ use_smart_aux_models: "false" }, {});
        ctxOff.load("llm.js");
        assert.strictEqual(ctxOff.llmPickAnalysisModel("gemini-3.5-flash-lite", keys, "smart"), "gemini-3.1-flash-lite");
        assert.strictEqual(ctxOff.llmPickUpgradeRetryModel("gemini-3.5-flash-lite", keys), "");
        return "Smart Aux Pool priority, failover, lite isolation & toggle OFF OK";
    }
});

// 74. v64: End-to-end 3.5-flash-lite pronoun patch via Smart Aux (helium) + free retry upgrade + status-check 1.3c
tests.push({
    name: "74. v64: Flash-Lite Smart Aux pronoun patch, free heavy retry upgrade & status-check 1.3c",
    fn: () => {
        const store = {};
        const called = [];
        const ctx = loadSandbox(
            { api_key_lines: "AIzaS_1\nAIzaS_2", use_smart_aux_models: "true", free_tier_model_cascade: "true" },
            store,
            (url, opts) => {
                const m = url.match(/models\/([^:]+):/);
                const modelId = m ? m[1] : "";
                called.push(modelId);
                const body = JSON.parse(opts.body);
                const userTxt = body.contents[0].parts[0].text;
                if (userTxt.indexOf('"items"') >= 0) {
                    return {
                        ok: true,
                        status: 200,
                        text: () => JSON.stringify({
                            candidates: [{ finishReason: "STOP", content: { parts: [{ text: '{"items":[{"id":"1","translation":"“Cha yên tâm, ta sẽ không khiến ngươi thất vọng.”"}]}' }] } }]
                        })
                    };
                }
                return {
                    ok: true,
                    status: 200,
                    text: () => JSON.stringify({
                        candidates: [{ finishReason: "STOP", content: { parts: [{ text: "Dòng một.\n“Chị yên tâm, em sẽ không khiến chị thất vọng.”\nDòng ba." }] } }]
                    })
                };
            }
        );
        ctx.load("translate.js");
        const res = ctx.execute("第一行。\n“爸，我不会让你失望。”\n第三行。", "zh-CN", "vi", "chapterContent", "gemini-3.5-flash-lite", "huyen-huyen");
        assert.strictEqual(res.ok, true);
        assert.strictEqual(called[0], "gemini-3.5-flash-lite", "Main translation uses 3.5-flash-lite");
        assert.strictEqual(called[1], "gemini-helium", "Smart Aux pronoun patch upgrades to gemini-helium");
        assert.strictEqual(JSON.parse(store.gemini_ft_state_v2).cursor, 1, "isAux Smart Aux must NOT mutate main cursor");

        // Full retry upgrade on single-line >= 3 pronoun leak
        const retryCalls = [];
        const ctxRet = loadSandbox(
            { api_key_lines: "AIzaS_1\nAIzaS_2", use_smart_aux_models: "true", free_tier_model_cascade: "true" },
            {},
            (url) => {
                const m = url.match(/models\/([^:]+):/);
                retryCalls.push(m ? m[1] : "");
                if (retryCalls.length === 1) {
                    return { ok: true, status: 200, text: () => JSON.stringify({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: "Tôi thích cậu và anh ấy lắm luôn." }] } }] }) };
                }
                return { ok: true, status: 200, text: () => JSON.stringify({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: "Ta thích ngươi và hắn." }] } }] }) };
            }
        );
        ctxRet.load("translate.js");
        const resRet = ctxRet.execute("我喜欢你和他。", "zh-CN", "vi", "chapterContent", "gemini-3.5-flash-lite", "huyen-huyen");
        assert.strictEqual(resRet.ok, true);
        assert.deepStrictEqual(retryCalls, ["gemini-3.5-flash-lite", "gemini-helium"], "Hard-chapter full retry must upgrade to gemini-helium");

        ctx.load("status-check.js");
        const stRes = ctx.execute();
        assert.strictEqual(stRes.ok, true);
        assert.ok(stRes.data.indexOf("Phụ trợ thông minh (1.3c): ĐANG BẬT") >= 0);
        return "Smart Aux patch + free heavy retry upgrade + status-check 1.3c OK";
    }
});

let passed = 0;
for (const t of tests) {
    try {
        const info = t.fn();
        console.log(`[PASS] ${t.name} -> ${info}`);
        passed++;
    } catch (e) {
        console.error(`[FAIL] ${t.name} -> ${e.message}`);
        process.exit(1);
    }
}
console.log(`\nALL ${passed}/${tests.length} TESTS PASSED!`);
