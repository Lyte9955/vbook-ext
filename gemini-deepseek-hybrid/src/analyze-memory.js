load('prompts.js');
load('llm.js');

var ANALYSIS_TABLE = "translation_memory";
var ANALYSIS_MAX_CHAPTERS = 30;
var ANALYSIS_BLOCK_LENGTH = 12000;
var ANALYSIS_MAX_MEMORY_ROWS = 2000;
var ANALYSIS_MAX_CONTEXT_ROWS = 60;
var ANALYSIS_MAX_ENTITIES = 40;

function execute() {
    var info;
    try {
        info = localBook.getInfo();
    } catch (e) {
        return Response.error("Không lấy được thông tin truyện: " + String(e));
    }
    if (!info || !info.id) {
        return Response.error("Action này chỉ dùng được khi mở cài đặt " + LLM_NAME + " Translate từ một truyện");
    }

    var apiKeys = analysisReadApiKeys();
    if (apiKeys.length === 0 && !(typeof llmHasDeepSeek === "function" && llmHasDeepSeek())) {
        if (typeof llmReadDeepSeekKeys === "function" && llmReadDeepSeekKeys().length > 0 && !llmReadBoolConfig("enable_deepseek", true)) {
            return Response.error("Bạn đang TẮT công tắc DeepSeek (mục 2.0) và chưa nhập Gemini key. Hãy bật mục 2.0 hoặc thêm Gemini key.");
        }
        return Response.error("Vui lòng thêm " + LLM_NAME + " API key trong cài đặt extension");
    }

    var chapterLimit = analysisReadInteger("memory_analysis_chapters", 5, 1, ANALYSIS_MAX_CHAPTERS);
    var chapters = analysisCollectChapters(info, chapterLimit);
    if (chapters.length === 0) {
        return Response.error("Không tìm thấy nội dung chương gốc đã lưu từ chương đang đọc trở đi");
    }

    var memory = analysisLoadMemory(String(info.id));
    var languages = translationRecalledLanguages(String(info.id));
    var analyzedChapters = 0;
    var analyzedBlocks = 0;
    var changedRows = 0;
    var failedChapters = [];
    var lastError = "";

    for (var chapterIndex = 0; chapterIndex < chapters.length; chapterIndex++) {
        var chapter = chapters[chapterIndex];
        var blocks = analysisSplitContent(chapter.text, ANALYSIS_BLOCK_LENGTH);
        var chapterFailed = false;

        for (var blockIndex = 0; blockIndex < blocks.length; blockIndex++) {
            var block = blocks[blockIndex];
            var result = analysisRequest(
                apiKeys,
                chapter,
                block,
                blockIndex,
                blocks.length,
                analysisBuildMemoryContext(memory, block),
                languages,
                String(info.id)
            );
            if (result.error) {
                chapterFailed = true;
                lastError = result.error;
                failedChapters.push("chương " + chapter.position + " (phần " + (blockIndex + 1) + "/" + blocks.length + ")");
                var lowErr = String(result.error).toLowerCase();
                if (lowErr.indexOf("toàn bộ api key") >= 0 || lowErr.indexOf("http 401") >= 0 || lowErr.indexOf("http 402") >= 0) {
                    chapterIndex = chapters.length;
                }
                break;
            }

            changedRows += analysisMergeEntities(
                String(info.id),
                memory,
                result.entities,
                block,
                chapter.position,
                translationIsChineseSource(block, languages.from),
                translationWritesHan(languages.to),
                languages.to
            );
            if (typeof llmMergeRelationshipItems === "function" && Array.isArray(result.entities) && result.entities.length > 0) {
                var relItems = [];
                var srcToTarget = {};
                for (var ri = 0; ri < result.entities.length; ri++) {
                    var ent = result.entities[ri];
                    if (ent && ent.source && ent.target) {
                        srcToTarget[String(ent.source).trim()] = String(ent.target).trim();
                    }
                }
                for (var rj = 0; rj < result.entities.length; rj++) {
                    var eObj = result.entities[rj];
                    if (!eObj || String(eObj.kind || "") !== "character" || !eObj.target) continue;
                    var eSrc = String(eObj.source || "").trim();
                    var eTgt = String(eObj.target).trim();
                    relItems.push({ name: eTgt, src: eSrc, gender: eObj.gender || "", role: eObj.role || "" });
                    if (Array.isArray(eObj.relationships)) {
                        for (var rk = 0; rk < eObj.relationships.length; rk++) {
                            var rObj = eObj.relationships[rk];
                            if (!rObj || !rObj["with"] || !rObj.type) continue;
                            var wSrc = String(rObj["with"]).trim();
                            var wTgt = srcToTarget[wSrc] || (memory[wSrc] && memory[wSrc].target) || wSrc;
                            relItems.push({
                                from: eTgt,
                                to: wTgt,
                                fromSrc: eSrc,
                                toSrc: wSrc,
                                fromGender: eObj.gender || "",
                                relation: String(rObj.type),
                                address: String(rObj.addressTo || "")
                            });
                        }
                    }
                }
                if (relItems.length > 0) {
                    llmMergeRelationshipItems(String(info.id), relItems, chapter.position, false);
                }
            }
            analyzedBlocks++;
        }
        if (!chapterFailed) analyzedChapters++;
    }

    if (analyzedBlocks === 0 && failedChapters.length > 0) {
        return Response.error(
            "Không phân tích được chương nào (" + failedChapters.join(", ") + "): " + lastError
        );
    }

    var message = "Đã phân tích " + analyzedChapters + "/" + chapters.length + " chương (" + analyzedBlocks +
        " phần), thực hiện " + changedRows + " lượt cập nhật bộ nhớ dịch";
    if (failedChapters.length > 0) {
        message += ". Bỏ qua do lỗi mạng/504: " + failedChapters.join(", ") + " (" + lastError + ")";
    }
    return Response.success(message);
}

function analysisCollectChapters(info, limit) {
    var toc;
    try {
        toc = localBook.getTableOfContent();
    } catch (e) {
        return [];
    }
    if (!toc || !toc.length) return [];
    var tocList = [];
    for (var tIdx = 0; tIdx < toc.length; tIdx++) {
        if (toc[tIdx]) tocList.push(toc[tIdx]);
    }
    if (tocList.length === 0) return [];
    tocList.sort(function (left, right) {
        return Number(left.position || 0) - Number(right.position || 0);
    });
    toc = tocList;

    var startPosition = parseInt(info.lastReadChapterIndex, 10);
    if (isNaN(startPosition) || startPosition < 0) startPosition = 0;
    var selected = [];
    var seenPositions = {};
    for (var index = 0; index < toc.length && selected.length < limit; index++) {
        var tocItem = toc[index];
        var position = Number(tocItem.position);
        if (isNaN(position) || position < startPosition) continue;
        if (String(tocItem.id || "").indexOf("_section_") >= 0) continue;
        if (seenPositions[position]) continue;

        var content;
        try {
            content = localBook.getChapterContent(position);
        } catch (e2) {
            continue;
        }
        if (!content || !content.content) continue;

        var cObj = content.content;
        var raw = (typeof cObj === "string" || (typeof cObj === "object" && typeof cObj.charAt === "function")) ? cObj : cObj.raw;
        if (raw === null || raw === undefined) raw = cObj[""];
        if (raw === null || raw === undefined || String(raw).trim() === "") continue;
        var cleaned = analysisCleanContent(String(raw));
        if (!cleaned) continue;

        seenPositions[position] = true;
        selected.push({
            position: position,
            title: analysisChapterTitle(tocItem.title, position),
            text: cleaned
        });
    }
    return selected;
}

function analysisChapterTitle(value, position) {
    if (typeof value === "string" || (typeof value === "object" && value !== null && typeof value.charAt === "function")) {
        var strVal = String(value).trim();
        if (strVal) return strVal;
    }
    if (value && value.raw) return String(value.raw);
    if (value && value[""]) return String(value[""]);
    if (value) {
        for (var key in value) {
            if (Object.prototype.hasOwnProperty.call(value, key) && value[key]) return String(value[key]);
        }
    }
    return "Chương " + position;
}

function analysisCleanContent(value) {
    var text = String(value || "");
    if (/<(?:p|div|br|span|h[1-6]|li|section|article|blockquote|html|body)\b[^>]*>/i.test(text)) {
        try {
            var withBreaks = text
                .replace(/<br\s*\/?>/gi, "\n")
                .replace(/<\/(?:p|div|h[1-6]|li|blockquote)>/gi, "\n");
            text = String(Html.parse(withBreaks).text() || "");
        } catch (e) {}
    }
    return String(text || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim();
}

function analysisSplitContent(text, maxLength) {
    var blocks = [];
    var remaining = String(text || "").trim();
    while (remaining.length > maxLength) {
        var cut = remaining.lastIndexOf("\n\n", maxLength);
        if (cut < Math.floor(maxLength * 0.6)) cut = remaining.lastIndexOf("\n", maxLength);
        if (cut < Math.floor(maxLength * 0.6)) cut = maxLength;
        blocks.push(remaining.substring(0, cut).trim());
        remaining = remaining.substring(cut).trim();
    }
    if (remaining) blocks.push(remaining);
    return blocks;
}

function analysisRequest(apiKeys, chapter, text, blockIndex, blockCount, memoryContext, languages, bookId) {
    var chinese = translationIsChineseSource(text, languages.from);
    var sourceName = chinese ? translationLanguageName("zh") : translationLanguageName(languages.from);
    var targetName = translationLanguageName(languages.to);
    var instruction = "Bạn là biên tập viên phân tích truyện để xây dựng bộ nhớ dịch bền vững từ " + sourceName +
        " sang " + targetName + ". " +
        "Chỉ trích xuất thông tin có độ tin cậy cao từ đoạn được cung cấp; không dịch toàn chương và không suy đoán khi thiếu bằng chứng. " +
        "Tên/cách dịch đã có trong BỘ NHỚ HIỆN TẠI là chuẩn bắt buộc, không tự đổi. " +
        "Phân biệt nhân vật trùng họ, gộp biệt danh vào đúng nhân vật, và ghi quan hệ theo góc nhìn của nhân vật đang xét. " +
        "Xưng hô chỉ ghi khi lời thoại hoặc vai vế cho thấy rõ. " +
        "Trả về duy nhất một JSON hợp lệ, không Markdown, dạng: " +
        '{"entities":[{"source":"tên/thuật ngữ đúng như nguyên văn","target":"cách dịch ổn định sang ngôn ngữ đích",' +
        '"kind":"character|place|organization|term","aliases":["biệt danh đúng như nguyên văn"],' +
        '"gender":"male|female|unknown","role":"vai trò ngắn gọn",' +
        '"relationships":[{"with":"tên nguyên văn của người kia","type":"quan hệ",' +
        '"addressTo":"danh xưng gọi người kia (vd: Lâm ca, học trưởng, sư phụ; không ghi đại từ tôi/cậu/anh/em)","addressFrom":"người kia gọi lại (không ghi đại từ tôi/cậu/anh/em)"}],' +
        '"note":"ghi chú ngắn cần cho các chương sau"}]}. ' +
        "source và aliases phải là chuỗi xuất hiện nguyên văn trong đoạn hoặc đã có trong bộ nhớ; target viết bằng " + targetName + ". " +
        "Không lấy đại từ, từ thông thường, câu dài, dữ liệu mơ hồ; tối đa " + ANALYSIS_MAX_ENTITIES + " mục.";

    var userText = "CHƯƠNG: " + chapter.title + " (vị trí " + chapter.position +
        ", phần " + (blockIndex + 1) + "/" + blockCount + ")";
    if (memoryContext) userText += "\n\nBỘ NHỚ HIỆN TẠI:\n" + memoryContext;
    userText += "\n\nNỘI DUNG CẦN PHÂN TÍCH:\n" + text;

    var result;
    var useDs = typeof llmHasDeepSeek === "function" && llmHasDeepSeek() && llmReadBoolConfig("deepseek_context_engine", false);
    var analysisModel = typeof llmPickAnalysisModel === "function" ? llmPickAnalysisModel(LLM_ANALYSIS_MODEL, apiKeys, "smart") : LLM_ANALYSIS_MODEL;
    if (useDs) {
        result = llmDeepSeekRequest(instruction, userText, { temperature: 0.1, maxTokens: 4096, json: true }, 65000);
        if ((result.error || !result.text) && apiKeys.length > 0) {
            result = llmRequest(
                apiKeys,
                llmBuildBody(analysisModel, instruction, userText, { temperature: 0.1, maxTokens: 4096, json: true, bookId: bookId || "", thinkingLevel: "MINIMAL", isAux: true, auxTier: "smart" }),
                65000
            );
        }
    } else {
        result = llmRequest(
            apiKeys,
            llmBuildBody(analysisModel, instruction, userText, { temperature: 0.1, maxTokens: 4096, json: true, bookId: bookId || "", thinkingLevel: "MINIMAL", isAux: true, auxTier: "smart" }),
            65000
        );
    }
    if (result.error) {
        analysisLog(
            "chapter=" + chapter.position +
            " part=" + (blockIndex + 1) + "/" + blockCount +
            " error=" + result.error
        );
        return { entities: [], error: result.error };
    }
    var parsed = analysisParseEntities(result.text);
    if (parsed.error) analysisLog("chapter=" + chapter.position + " parseError=" + parsed.error);
    return parsed;
}

function analysisParseEntities(value) {
    var text = analysisStripFence(value);
    var data;
    try {
        data = JSON.parse(text);
    } catch (e) {
        data = null;
        var arrIdx = text.indexOf("[");
        var objIdx = text.indexOf("{");
        var tryArrayFirst = arrIdx >= 0 && (objIdx < 0 || arrIdx < objIdx);
        var candidates = tryArrayFirst
            ? [text.match(/\[[\s\S]*\]/), text.match(/\{[\s\S]*\}/)]
            : [text.match(/\{[\s\S]*\}/), text.match(/\[[\s\S]*\]/)];
        for (var ci = 0; ci < candidates.length && !data; ci++) {
            if (!candidates[ci]) continue;
            try { data = JSON.parse(candidates[ci][0]); } catch (e2) {}
        }
    }
    var entities = null;
    if (Array.isArray(data)) {
        entities = data;
    } else if (data && Array.isArray(data.entities)) {
        entities = data.entities;
    } else if (data && Array.isArray(data.items)) {
        entities = data.items;
    } else if (data && data.result && Array.isArray(data.result.entities)) {
        entities = data.result.entities;
    } else if (data && data.data && Array.isArray(data.data.entities)) {
        entities = data.data.entities;
    }
    if (!entities && data && typeof data === "object") {
        var discovered = [];
        for (var key in data) {
            if (!data.hasOwnProperty(key) || !Array.isArray(data[key])) continue;
            for (var itemIndex = 0; itemIndex < data[key].length; itemIndex++) {
                var item = data[key][itemIndex];
                if (item && (item.source || item.target)) discovered.push(item);
            }
        }
        if (discovered.length > 0) entities = discovered;
        else return { entities: [], error: "" };
    }
    if (!entities) return { entities: [], error: LLM_NAME + " trả về JSON không thể phân tích" };
    return { entities: entities.slice(0, ANALYSIS_MAX_ENTITIES), error: "" };
}

function analysisLoadMemory(bookId) {
    var memory = {};
    try {
        var total = Number(localDatabase.count(bookId, ANALYSIS_TABLE)) || 0;
        var rows = [];
        if (total > ANALYSIS_MAX_MEMORY_ROWS) {
            var half = Math.floor(ANALYSIS_MAX_MEMORY_ROWS / 2);
            var headRows = localDatabase.list(bookId, ANALYSIS_TABLE, 0, half);
            var tailRows = localDatabase.list(bookId, ANALYSIS_TABLE, Math.max(0, total - half), half);
            for (var h = 0; headRows && h < headRows.length; h++) rows.push(headRows[h]);
            for (var tl = 0; tailRows && tl < tailRows.length; tl++) rows.push(tailRows[tl]);
        } else {
            var allRows = localDatabase.list(bookId, ANALYSIS_TABLE, 0, total);
            for (var a = 0; allRows && a < allRows.length; a++) rows.push(allRows[a]);
        }
        for (var index = 0; rows && index < rows.length; index++) {
            if (!rows[index]) continue;
            var key = analysisOneLine(rows[index].key);
            if (!key) continue;
            memory[key] = analysisParseMemoryValue(rows[index].value);
        }
    } catch (e) {}
    return memory;
}

function analysisParseMemoryValue(value) {
    var raw = String(value || "");
    try {
        var parsed = JSON.parse(raw);
        if (parsed && parsed.target) return parsed;
    } catch (e) {}
    return { target: raw, kind: "term", note: "", aliases: [], relationships: [], chapters: [] };
}

function analysisBuildMemoryContext(memory, text) {
    var lines = [];
    for (var source in memory) {
        if (!memory.hasOwnProperty(source)) continue;
        var data = memory[source] || {};
        var aliases = Array.isArray(data.aliases) ? data.aliases : [];
        var matched = translationTermInText(text, source);
        for (var aliasIndex = 0; !matched && aliasIndex < aliases.length; aliasIndex++) {
            if (translationTermInText(text, String(aliases[aliasIndex]))) matched = true;
        }
        if (!matched) continue;

        var line = "- " + source;
        if (aliases.length > 0) line += " (còn gọi: " + aliases.join(", ") + ")";
        line += " => " + String(data.target || "") + " [" + String(data.kind || "term") + "]";
        var details = [];
        if (data.gender && data.gender !== "unknown") details.push("giới tính " + data.gender);
        if (data.role) details.push(String(data.role));
        if (data.note) details.push(String(data.note));
        if (data.autoNote) details.push(String(data.autoNote));
        if (Array.isArray(data.relationships)) {
            for (var relationshipIndex = 0; relationshipIndex < data.relationships.length; relationshipIndex++) {
                var relationship = data.relationships[relationshipIndex];
                if (!relationship || !relationship["with"] || !relationship.type) continue;
                var relationshipText = relationship["with"] + ": " + relationship.type;
                if (relationship.addressTo) relationshipText += ", gọi " + relationship.addressTo;
                if (relationship.addressFrom) relationshipText += ", được gọi " + relationship.addressFrom;
                details.push(relationshipText);
            }
        }
        if (details.length > 0) line += " — " + details.join("; ");
        lines.push(line);
        if (lines.length >= ANALYSIS_MAX_CONTEXT_ROWS) break;
    }
    return lines.join("\n");
}

function analysisCopyPlainMap(dict) {
    var out = {};
    if (!dict) return out;
    for (var k in dict) {
        if (Object.prototype.hasOwnProperty.call(dict, k)) {
            out[String(k)] = dict[k];
        }
    }
    return out;
}

function analysisSyncToQt(items, chinese, isViTarget, bookId) {
    if (!chinese || !isViTarget) return;
    if (analysisReadConfig("sync_memory_to_qt", "true") !== "true") return;
    if (!Array.isArray(items) || items.length === 0) return;
    var canAddName = typeof localBook !== "undefined" && localBook && typeof localBook.addQtName === "function";
    var canAddVp = typeof localBook !== "undefined" && localBook && typeof localBook.addQtVietPhrase === "function";
    if (!canAddName && !canAddVp) return;

    var minHits = analysisReadInteger("qt_sync_min_hits", 2, 1, 5);
    var allowTermSync = analysisReadConfig("sync_term_to_qt", "false") === "true";
    var qtNames = {};
    var qtVp = {};
    try { qtNames = analysisCopyPlainMap(localBook.getQtNames()); } catch (eN) {}
    try { qtVp = analysisCopyPlainMap(localBook.getQtVietPhrases()); } catch (eV) {}

    var pending = null;
    var pendingChanged = false;
    if (minHits > 1 && bookId && typeof LLM_QT_PENDING_PREFIX !== "undefined") {
        try {
            var rawPend = JSON.parse(String(localStorage.getItem(LLM_QT_PENDING_PREFIX + String(bookId)) || "{}"));
            pending = (rawPend && typeof rawPend === "object" && !Array.isArray(rawPend)) ? rawPend : {};
        } catch (eP) {
            pending = {};
        }
    }

    for (var i = 0; i < items.length; i++) {
        var it = items[i];
        if (!it || !it.source || !it.target) continue;
        var src = String(it.source).trim();
        var tgt = String(it.target).trim();
        var kind = String(it.kind || "term");
        if (src.length < 2 || src.length > 20 || tgt.length < 2 || tgt.length > 60) continue;
        if (analysisContainsChinese(tgt)) continue;
        if (qtNames[src] || qtVp[src]) continue;
        var isNameKind = (kind === "character" || kind === "place" || kind === "organization");
        if (!isNameKind && (!allowTermSync || src.length < 3)) continue;
        try {
            if (typeof Qt !== "undefined" && Qt && typeof Qt.translate === "function") {
                var qtRes = Qt.translate(src, "vi", { convert_simplified: true, first_capitalize: false });
                var qtOut = qtRes && qtRes.translateText ? String(qtRes.translateText).replace(/\s+/g, " ").trim() : "";
                var wantOut = tgt.replace(/\s+/g, " ").trim();
                if (qtOut && wantOut && (isNameKind ? (qtOut === wantOut) : (qtOut.toLowerCase() === wantOut.toLowerCase()))) continue;
            }
        } catch (eQt) {}

        var hits = Math.max(1, Number(it.chaptersCount || 1));
        if (pending && pending[src]) {
            hits = Math.max(hits, Number(pending[src].n || 1) + 1);
        }
        if (!pending || hits >= minHits) {
            if (isNameKind) {
                if (canAddName && !qtNames[src]) {
                    try { localBook.addQtName(src, tgt); qtNames[src] = tgt; llmQtAppendSyncLog(bookId, src, tgt); } catch (e1) {}
                }
            } else {
                if (canAddVp && !qtVp[src] && !qtNames[src]) {
                    try { localBook.addQtVietPhrase(src, tgt); qtVp[src] = tgt; llmQtAppendSyncLog(bookId, src, tgt); } catch (e2) {}
                }
            }
            if (pending && pending[src]) {
                delete pending[src];
                pendingChanged = true;
            }
        } else {
            pending[src] = { t: tgt, k: kind, n: hits };
            pendingChanged = true;
        }
    }
    if (pending && pendingChanged) {
        try {
            var pKeys = [];
            for (var pk in pending) {
                if (pending.hasOwnProperty(pk)) pKeys.push(pk);
            }
            if (pKeys.length > 200) {
                var pTrim = {};
                for (var pi = pKeys.length - 200; pi < pKeys.length; pi++) pTrim[pKeys[pi]] = pending[pKeys[pi]];
                pending = pTrim;
            }
            localStorage.setItem(LLM_QT_PENDING_PREFIX + String(bookId), JSON.stringify(pending));
            if (typeof llmTouchBookStorage === "function") llmTouchBookStorage(bookId);
        } catch (eSaveP) {}
    }
}

function analysisMergeEntities(bookId, memory, entities, text, position, chinese, chineseTarget, targetLang) {
    if (!Array.isArray(entities) || entities.length === 0) return 0;
    var records = [];
    var qtSyncItems = [];
    var touched = {};
    var bookNames = {};
    var qtNames = {};
    var qtVp = {};
    if (chinese && !chineseTarget && String(targetLang || "vi") === "vi") {
        try { bookNames = analysisCopyPlainMap(localBook.getNames()); } catch (eBn) {}
        try { qtNames = analysisCopyPlainMap(localBook.getQtNames()); } catch (eQn) {}
        try { qtVp = analysisCopyPlainMap(localBook.getQtVietPhrases()); } catch (eQv) {}
    }

    for (var index = 0; index < entities.length; index++) {
        var entity = entities[index];
        if (!entity) continue;
        var source = analysisOneLine(entity.source);
        var target = analysisOneLine(entity.target);
        if (!source || !target) continue;
        // A Chinese "translation" makes the model keep the source text; see translate.js.
        if (analysisContainsChinese(target) && !chineseTarget) continue;

        var canonical = analysisFindCanonical(memory, source);
        if (!canonical && !translationIsMemoryTerm(source, target, text, chinese)) continue;
        if (!canonical) canonical = source;
        if (touched[canonical]) continue;

        var dictTarget = analysisOneLine(bookNames[canonical] || qtNames[canonical] || qtVp[canonical] || "");
        var old = memory[canonical] || {};
        var merged = {};
        merged.target = analysisOneLine(old.target) || dictTarget || target;
        merged.kind = analysisNormalizeKind(old.kind || entity.kind);
        merged.note = analysisOneLine(old.note || "");
        merged.aliases = analysisMergeAliases(old.aliases, entity.aliases, canonical, text, chinese);
        if (source !== canonical && merged.aliases.indexOf(source) < 0) merged.aliases.push(source);
        merged.gender = analysisMergeSingle(old.gender, entity.gender, "unknown");
        merged.role = analysisMergeText(old.role, entity.role, 400);
        merged.relationships = analysisMergeRelationships(old.relationships, entity.relationships);
        merged.autoNote = analysisMergeText(old.autoNote, entity.note, 500);
        merged.chapters = analysisMergeChapters(old.chapters, position);
        merged.updatedAt = new Date().getTime();

        memory[canonical] = merged;
        records.push({ key: canonical, value: JSON.stringify(merged) });
        qtSyncItems.push({ source: canonical, target: merged.target, kind: merged.kind, chaptersCount: merged.chapters.length });
        touched[canonical] = true;
    }

    if (records.length === 0) return 0;
    var upserted = 0;
    try {
        upserted = Number(localDatabase.upsertAll(bookId, ANALYSIS_TABLE, records)) || 0;
    } catch (e) {
        upserted = 0;
    }
    var isViTarget = !chineseTarget && String(targetLang || "vi") === "vi";
    analysisSyncToQt(qtSyncItems, chinese, isViTarget, bookId);
    return upserted;
}

function analysisFindCanonical(memory, source) {
    if (memory[source]) return source;
    for (var key in memory) {
        if (!memory.hasOwnProperty(key)) continue;
        var aliases = memory[key] && Array.isArray(memory[key].aliases) ? memory[key].aliases : [];
        for (var index = 0; index < aliases.length; index++) {
            if (String(aliases[index]) === source) return key;
        }
    }
    return "";
}

function analysisMergeAliases(oldAliases, newAliases, source, text, chinese) {
    var result = [];
    var lists = [Array.isArray(oldAliases) ? oldAliases : [], Array.isArray(newAliases) ? newAliases : []];
    for (var listIndex = 0; listIndex < lists.length; listIndex++) {
        for (var index = 0; index < lists[listIndex].length; index++) {
            var alias = analysisOneLine(lists[listIndex][index]);
            if (!alias || alias === source) continue;
            if (chinese && !analysisContainsChinese(alias)) continue;
            if (listIndex === 1 && !translationTermInText(text, alias)) continue;
            if (result.indexOf(alias) < 0) result.push(alias);
            if (result.length >= 20) return result;
        }
    }
    return result;
}

function analysisMergeRelationships(oldRelationships, newRelationships) {
    var result = [];
    var seen = {};
    var lists = [
        Array.isArray(oldRelationships) ? oldRelationships : [],
        Array.isArray(newRelationships) ? newRelationships : []
    ];
    for (var listIndex = 0; listIndex < lists.length; listIndex++) {
        for (var index = 0; index < lists[listIndex].length; index++) {
            var item = lists[listIndex][index];
            if (!item) continue;
            var withName = analysisOneLine(item["with"]);
            var type = analysisOneLine(item.type);
            if (!withName || !type) continue;
            var key = withName.toLowerCase() + "|" + type.toLowerCase();
            if (seen[key]) continue;
            seen[key] = true;
            result.push({
                "with": withName,
                type: type,
                addressTo: analysisOneLine(item.addressTo || ""),
                addressFrom: analysisOneLine(item.addressFrom || "")
            });
            if (result.length >= 20) return result;
        }
    }
    return result;
}

function analysisMergeChapters(oldChapters, position) {
    var result = Array.isArray(oldChapters) ? oldChapters.slice(0) : [];
    if (result.indexOf(position) < 0) result.push(position);
    if (result.length > 30) result = result.slice(result.length - 30);
    return result;
}

function analysisMergeSingle(oldValue, newValue, fallback) {
    var oldText = analysisOneLine(oldValue || "");
    var newText = analysisOneLine(newValue || "");
    if (oldText && oldText !== fallback) return oldText;
    return newText || oldText || fallback;
}

function analysisMergeText(oldValue, newValue, maxLength) {
    var oldText = analysisOneLine(oldValue || "");
    var newText = analysisOneLine(newValue || "");
    if (!oldText) return newText.substring(0, maxLength);
    if (!newText || oldText.indexOf(newText) >= 0) return oldText.substring(0, maxLength);
    return (oldText + "; " + newText).substring(0, maxLength);
}

function analysisNormalizeKind(value) {
    var kind = String(value || "term").toLowerCase();
    if (kind === "character" || kind === "place" || kind === "organization" || kind === "term") return kind;
    return "term";
}

function analysisReadApiKeys() {
    return llmReadGeminiKeys();
}

function analysisReadConfig(key, fallback) {
    try {
        var value = localConfig.getItem(translationConfigKey(key));
        if (value === null || value === undefined) return fallback;
        var text = String(value);
        return text.trim() === "" ? fallback : text;
    } catch (e) {
        return fallback;
    }
}

function analysisReadInteger(key, fallback, min, max) {
    var value = parseInt(analysisReadConfig(key, String(fallback)), 10);
    if (isNaN(value)) value = fallback;
    if (value < min) value = min;
    if (value > max) value = max;
    return value;
}



function analysisStripFence(value) {
    var text = String(value || "").trim();
    var exact = text.match(/^```[^\n]*\n([\s\S]*?)\n```$/);
    if (exact) return exact[1];
    var embedded = text.match(/```[^\n]*\n([\s\S]*?)\n```/);
    return embedded ? embedded[1] : text;
}

function analysisContainsChinese(value) {
    return /(?:[\u2e80-\u2eff\u2f00-\u2fdf\u3007\u3400-\u9fff\uf900-\ufaff]|[\ud840-\ud87f][\udc00-\udfff])/.test(String(value || ""));
}

function analysisOneLine(value) {
    return String(value || "").replace(/[\r\n\t]+/g, " ").replace(/\s{2,}/g, " ").trim();
}

function analysisLog(message) {
    console.log("[" + LLM_NAME + " Memory Analysis] " + String(message));
}
