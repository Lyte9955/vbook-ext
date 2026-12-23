load('prompts.js');
load('llm.js');

function execute() {
    try {
        var gemKeys = llmReadGeminiKeys();
        var dsKeys = llmReadDeepSeekKeys();
        var dsEnabled = llmReadBoolConfig("enable_deepseek", true);
        var qtPolishOn = llmReadBoolConfig("qt_polish_mode", false);
        var now = new Date().getTime();
        var state = llmLoadState(now);

        var activeFps = {};
        var deadAuth = 0;
        var deadAuthMap = {};
        var deadKeyNums = [];
        for (var kIdx = 0; kIdx < gemKeys.length; kIdx++) {
            var kFp = llmKeyFingerprint(gemKeys[kIdx]);
            activeFps[kFp] = true;
            if (state.authDead[kFp] && Number(state.authDead[kFp]) > now) {
                deadAuth++;
                deadAuthMap[kFp] = true;
                deadKeyNums.push("#" + (kIdx + 1));
            }
        }

        var coolingByModel = {};
        for (var bKey in state.buckets) {
            if (!state.buckets.hasOwnProperty(bKey)) continue;
            var parts = bKey.split("::");
            var fpPart = parts[0];
            if (!activeFps[fpPart] || deadAuthMap[fpPart]) continue;
            var b = state.buckets[bKey];
            if (b && b.coolUntil && Number(b.coolUntil) > now) {
                var mName = parts.length > 1 ? parts[1] : "unknown";
                if (!coolingByModel[mName]) coolingByModel[mName] = { rpd: 0, rpm: 0, server: 0, other: 0 };
                if (b.coolReason === "rpd" || b.coolReason === "limit_zero") coolingByModel[mName].rpd++;
                else if (b.coolReason === "rpm") coolingByModel[mName].rpm++;
                else if (b.coolReason === "timeout" || b.coolReason === "server") coolingByModel[mName].server++;
                else coolingByModel[mName].other++;
            }
        }

        var lines = [];
        lines.push("Phiên bản extension: v64");
        var aliveKeys = Math.max(0, gemKeys.length - deadAuth);
        var nextCursorPos = gemKeys.length > 0 ? ((state.cursor % gemKeys.length) + 1) : 0;
        lines.push("Gemini API keys: " + gemKeys.length + " key (sống: " + aliveKeys + ", lỗi 401/403: " + deadAuth + ")");
        if (gemKeys.length > 0) {
            lines.push("Con trỏ gọi tuần tự kế tiếp: #" + nextCursorPos + "/" + gemKeys.length);
        }
        if (deadKeyNums.length > 0) {
            lines.push("Vị trí key lỗi 401/403: " + deadKeyNums.join(", "));
        }
        var deadDs = 0;
        if (state.dsAuthDead) {
            for (var dIdx = 0; dIdx < dsKeys.length; dIdx++) {
                var dFp = llmKeyFingerprint(dsKeys[dIdx]);
                if (state.dsAuthDead[dFp] && Number(state.dsAuthDead[dFp]) > now) {
                    deadDs++;
                }
            }
        }
        var dsStatusText = dsEnabled ? "ĐANG BẬT" : "ĐANG TẮT";
        var dsCtxEngineOn = llmReadBoolConfig("deepseek_context_engine", false);
        var dsModeNote = dsEnabled ? (dsCtxEngineOn ? " | Ngữ cảnh: DeepSeek" : " | Chỉ cứu hộ (Ngữ cảnh: Gemini)") : "";
        var dsDeadNote = deadDs > 0 ? (" | Tạm ngắt 401/402/403: " + deadDs + "/" + dsKeys.length) : "";
        lines.push("DeepSeek / Gitapihub: " + dsStatusText + " (" + dsKeys.length + " key" + dsModeNote + dsDeadNote + ")");
        lines.push("Chế độ QT-Polish (dịch thô QT -> AI làm mượt): " + (qtPolishOn ? "ĐANG BẬT" : "ĐANG TẮT"));
        lines.push("Mức suy luận dịch chính (1.3b): " + llmReadConfig("main_thinking_level", "balanced"));
        lines.push("Phụ trợ thông minh (1.3c): " + (llmReadBoolConfig("use_smart_aux_models", true) ? "ĐANG BẬT (Helium/3.8/3.6/Hydrogen)" : "ĐANG TẮT (Flash-Lite)"));

        var hasCooling = false;
        for (var m in coolingByModel) {
            if (!coolingByModel.hasOwnProperty(m)) continue;
            hasCooling = true;
            var c = coolingByModel[m];
            var busy = c.rpd + c.rpm + c.server + c.other;
            var readyCnt = Math.max(0, aliveKeys - busy);
            lines.push("- " + m + ": SẴN SÀNG " + readyCnt + "/" + gemKeys.length +
                " | RPD: " + c.rpd + " | RPM: " + c.rpm + " | 503/504: " + c.server +
                (c.other > 0 ? (" | Khác: " + c.other) : ""));
        }
        if (gemKeys.length === 0) {
            lines.push("⚠️ Chưa nhập Gemini API key (vào Cài đặt → mục 1.1 để dán ít nhất 1 key).");
        } else if (!hasCooling) {
            lines.push("- Toàn bộ " + aliveKeys + "/" + gemKeys.length + " key Gemini đều SẴN SÀNG.");
        }

        if (state.modelOverload) {
            var ovList = [];
            for (var om in state.modelOverload) {
                if (!state.modelOverload.hasOwnProperty(om)) continue;
                var ov = state.modelOverload[om];
                if (ov && Number(ov.until || 0) > now) {
                    var remMin = Math.max(1, Math.ceil((Number(ov.until) - now) / 60000));
                    var ovTag = ov.reason ? (String(ov.reason) + ", ") : "";
                    ovList.push(om + " (" + ovTag + "còn ~" + remMin + "p)");
                }
            }
            if (ovList.length > 0) {
                lines.push("- Model đang tạm tránh do quá tải: " + ovList.join(", "));
            }
        }
        if (state.modelDead) {
            var deadModels = [];
            for (var dm in state.modelDead) {
                if (state.modelDead.hasOwnProperty(dm) && Number(state.modelDead[dm]) > now) deadModels.push(dm);
            }
            if (deadModels.length > 0) {
                lines.push("- Model tạm bỏ qua (404): " + deadModels.join(", "));
            }
        }

        try {
            var info = localBook.getInfo();
            if (info && info.id) {
                var bid = String(info.id);
                var bridgeOn = llmReadBoolConfig("use_context_bridge", true);
                var rawStory = "";
                try { rawStory = String(localStorage.getItem(LLM_STORY_STATE_PREFIX + bid) || "").trim(); } catch (eS) {}
                var rawTail = "";
                try { rawTail = String(localStorage.getItem(LLM_CONTEXT_BRIDGE_PREFIX + bid) || "").trim(); } catch (eT) {}
                if (!bridgeOn) {
                    lines.push("Ngữ cảnh truyện: mục 3.3 đang TẮT (trong kho còn " + rawStory.length + " ký tự)");
                } else {
                    var ctxEngineLabel = (dsEnabled && dsCtxEngineOn && deadDs < dsKeys.length) ? "DeepSeek" : "Gemini Flash-Lite";
                    lines.push("Ngữ cảnh truyện (story_state, " + ctxEngineLabel + "): " + (rawStory ? rawStory.length + " ký tự" : "chưa có"));
                    lines.push("Cầu nối cuối chương: " + (rawTail ? rawTail.length + " ký tự" : "chưa có"));
                }
                var syncCnt = "";
                try { syncCnt = String(localStorage.getItem(LLM_DS_SYNC_COUNT_PREFIX + bid) || ""); } catch (eSc) {}
                if (syncCnt) lines.push("Số lượt đồng bộ ngữ cảnh: " + syncCnt);
                var qtLog = typeof llmQtLoadSyncLog === "function" ? llmQtLoadSyncLog(bid) : [];
                if (qtLog.length > 0) {
                    lines.push("Từ mới đã ghi sang QT (gần nhất): " + qtLog.slice(Math.max(0, qtLog.length - 5)).join(", ") + " (nhật ký: " + qtLog.length + " từ)");
                }
                var qtPendingCnt = 0;
                try {
                    var qtPend = JSON.parse(String(localStorage.getItem(LLM_QT_PENDING_PREFIX + bid) || "{}"));
                    for (var qpk in qtPend) {
                        if (qtPend.hasOwnProperty(qpk)) qtPendingCnt++;
                    }
                } catch (eQp) {}
                if (qtPendingCnt > 0) lines.push("Từ mới đang chờ xuất hiện lại trước khi ghi QT: " + qtPendingCnt);
                try {
                    var memCount = localDatabase.count(bid, "translation_memory");
                    lines.push("Bộ nhớ dịch (translation_memory): " + memCount + " mục" + (memCount > 2000 ? " (vượt 2000 — nên giữ gọn)" : ""));
                } catch (eMc) {}
                if (typeof llmLoadRelationshipGraph === "function") {
                    var relGraph = llmLoadRelationshipGraph(bid);
                    if (relGraph && relGraph.total > 0) {
                        var relOn = llmReadBoolConfig("use_relationship_graph", true);
                        var relInfo = "Sơ đồ quan hệ (" + (relOn ? "BẬT" : "TẮT") + "): " + relGraph.nodeCount + " nhân vật, " + relGraph.edgeCount + " quan hệ";
                        var maxSeen = typeof llmLoadMaxChapter === "function" ? llmLoadMaxChapter(bid) : 0;
                        if (maxSeen > 0) relInfo += " (mốc ch." + maxSeen + ")";
                        lines.push(relInfo);
                        var sampleEdges = [];
                        for (var rek in relGraph.edges) {
                            if (!relGraph.edges.hasOwnProperty(rek)) continue;
                            var red = relGraph.edges[rek];
                            if (red && red.a && red.b && red.rel) {
                                sampleEdges.push(red.a + " -> " + red.b + " (" + red.rel + ")");
                            }
                        }
                        if (sampleEdges.length > 0) {
                            lines.push("- Quan hệ gần nhất: " + sampleEdges.slice(Math.max(0, sampleEdges.length - 5)).join(" | "));
                        }
                    }
                }
            }
        } catch (eBook) {}

        if (typeof llmLoadDailyUsage === "function") {
            var daily = llmLoadDailyUsage(now);
            var usageParts = [];
            for (var um in daily.models) {
                if (!daily.models.hasOwnProperty(um)) continue;
                var u = daily.models[um];
                usageParts.push(um + ": " + Number(u.ok || 0) + " OK" + (Number(u.err || 0) > 0 ? ("/" + Number(u.err) + " lỗi") : ""));
            }
            if (daily.deepseek && (Number(daily.deepseek.ok || 0) > 0 || Number(daily.deepseek.err || 0) > 0)) {
                usageParts.push("DeepSeek: " + Number(daily.deepseek.ok || 0) + " OK" + (Number(daily.deepseek.err || 0) > 0 ? ("/" + Number(daily.deepseek.err) + " lỗi") : ""));
            }
            if (daily.events) {
                if (Number(daily.events.RESCUE || 0) > 0) usageParts.push("Cứu hộ: " + Number(daily.events.RESCUE));
                if (Number(daily.events.PRONOUN_FIX || 0) > 0) usageParts.push("Sửa đại từ: " + Number(daily.events.PRONOUN_FIX));
                if (Number(daily.events.TRUNC_FIX || 0) > 0) usageParts.push("Vá cụt chương: " + Number(daily.events.TRUNC_FIX));
            }
            if (usageParts.length > 0) {
                lines.push("Thống kê hôm nay (" + daily.day + " PT): " + usageParts.join(" | "));
            }
        }

        if (typeof llmLoadRecentErrors === "function") {
            var recentErrors = llmLoadRecentErrors();
            if (recentErrors.length > 0) {
                var showCount = Math.min(recentErrors.length, 10);
                lines.push("Nhật ký " + showCount + "/" + recentErrors.length + " lỗi/cứu hộ gần nhất:");
                for (var eIdx = recentErrors.length - 1; eIdx >= recentErrors.length - showCount; eIdx--) {
                    var rec = recentErrors[eIdx];
                    var ageSec = Math.max(0, Math.floor((now - Number(rec.at || now)) / 1000));
                    var ageText = ageSec < 60
                        ? (ageSec + "s trước")
                        : (ageSec < 3600 ? (Math.floor(ageSec / 60) + "p trước") : (Math.floor(ageSec / 3600) + "g trước"));
                    lines.push("- [" + ageText + "][" + (rec.stage || "ERR") + "] " + (rec.detail || ""));
                }
            } else {
                lines.push("Nhật ký lỗi gần đây: không có lỗi nào.");
            }
        }

        var report = lines.join("\n");
        console.log(report);
        return Response.success(report);
    } catch (e) {
        return Response.error("Không thể kiểm tra trạng thái: " + String(e));
    }
}
