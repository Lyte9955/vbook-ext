load('baidu.js');
load('prompts.js');
load('llm.js');

var TRANSLATION_MEMORY_TABLE = "translation_memory";
var MAX_MEMORY_ROWS = 2000;
var MAX_MEMORY_MATCHES = 80;
var MAX_MEMORY_PROMPT_CHARS = 3000;
var MAX_MEMORY_LINE_CHARS = 140;
var MAX_LEARNED_ITEMS = 20;
var MAX_CHINESE_REPAIR_FRAGMENTS = 40;
var CHINESE_FRAGMENT_CONTEXT_LENGTH = 70;
var CHAPTER_SOFT_BUDGET_MS = 55000;
var CHAPTER_HARD_BUDGET_MS = 85000;

var HAN_CHAR_TEST_RE = /(?:[\u2e80-\u2eff\u2f00-\u2fdf\u3007\u3400-\u9fff\uf900-\ufaff]|[\ud840-\ud87f][\udc00-\udfff])/;
var HAN_CHAR_COUNT_RE = /(?:[\u2e80-\u2eff\u2f00-\u2fdf\u3007\u3400-\u9fff\uf900-\ufaff]|[\ud840-\ud87f][\udc00-\udfff])/g;
var HAN_FRAGMENT_RE = /(?:[\u2e80-\u2eff\u2f00-\u2fdf\u3007\u3400-\u9fff\uf900-\ufaff]|[\ud840-\ud87f][\udc00-\udfff])+/g;

var BAN_PRONOUN_RE = /(?:^|[\s,;:.\-\/()“"'])(?:tôi|tớ|cậu|mình|bạn|anh|em|chị|chú|cháu|bác|con|tao|mày)(?=$|[\s,;:.\-\/()”"'])/i;
var SAN_LATIN_CHARS = "A-Za-z\\u00C0-\\u024F\\u1E00-\\u1EFF";
var SAN_UPPER_CHARS = "A-Z\\u00C0-\\u00D6\\u00D8-\\u00DE\\u0102\\u0110\\u0128\\u0168\\u01A0\\u01AF" +
    "\\u1EA0\\u1EA2\\u1EA4\\u1EA6\\u1EA8\\u1EAA\\u1EAC\\u1EAE\\u1EB0\\u1EB2\\u1EB4\\u1EB6" +
    "\\u1EB8\\u1EBA\\u1EBC\\u1EBE\\u1EC0\\u1EC2\\u1EC4\\u1EC6\\u1EC8\\u1ECA\\u1ECC\\u1ECE" +
    "\\u1ED0\\u1ED2\\u1ED4\\u1ED6\\u1ED8\\u1EDA\\u1EDC\\u1EDE\\u1EE0\\u1EE2\\u1EE4\\u1EE6" +
    "\\u1EE8\\u1EEA\\u1EEC\\u1EEE\\u1EF0\\u1EF2\\u1EF4\\u1EF6\\u1EF8";
var SAN_LOWER_CHARS = "a-z\\u00DF-\\u00F6\\u00F8-\\u00FF\\u0103\\u0111\\u0129\\u0169\\u01A1\\u01B0" +
    "\\u1EA1\\u1EA3\\u1EA5\\u1EA7\\u1EA9\\u1EAB\\u1EAD\\u1EAF\\u1EB1\\u1EB3\\u1EB5\\u1EB7" +
    "\\u1EB9\\u1EBB\\u1EBD\\u1EBF\\u1EC1\\u1EC3\\u1EC5\\u1EC7\\u1EC9\\u1ECB\\u1ECD\\u1ECF" +
    "\\u1ED1\\u1ED3\\u1ED5\\u1ED7\\u1ED9\\u1EDB\\u1EDD\\u1EDF\\u1EE1\\u1EE3\\u1EE5\\u1EE7" +
    "\\u1EE9\\u1EEB\\u1EED\\u1EEF\\u1EF1\\u1EF3\\u1EF5\\u1EF7\\u1EF9";
var SAN_RE_CJK_PERIOD = new RegExp("\\u3002([" + SAN_LATIN_CHARS + "\\u201C\\(\\[\\u3010])", "g");
var SAN_RE_EM_DASH = new RegExp("([" + SAN_LATIN_CHARS + "0-9\\u201D\\u3011)\\]])\\u2014([" + SAN_LATIN_CHARS + "0-9\\u201C\\u3010(\\[])", "g");
var SAN_RE_PUNCT_SPACE = new RegExp("([,;:\\!\\?])([" + SAN_LATIN_CHARS + "\\u201C\\(\\[\\u3010])", "g");
var SAN_RE_SENTENCE_DOT = new RegExp("([" + SAN_LATIN_CHARS + "])\\.([" + SAN_UPPER_CHARS + "])", "g");
var SAN_RE_DIGIT_SENTENCE_DOT = new RegExp("([0-9])\\.([" + SAN_UPPER_CHARS + "][" + SAN_LOWER_CHARS + "])", "g");
var SAN_RE_ELLIPSIS_JOIN = new RegExp("([" + SAN_LATIN_CHARS + "])\\.\\.\\.([" + SAN_LATIN_CHARS + "])", "g");
var SAN_RE_OPEN_QUOTE = new RegExp("([" + SAN_LATIN_CHARS + ",.;:!\\?])([\\u201C\\u3010\\(\\[])", "g");
var SAN_RE_CLOSE_QUOTE = new RegExp("([\\u201D\\u3011)\\]])([" + SAN_LATIN_CHARS + "])", "g");

function execute(text, from, to, source, model, style) {
    var chapterStartMs = new Date().getTime();
    var chapterDeadlineMs = chapterStartMs + CHAPTER_HARD_BUDGET_MS;
    text = String(text || "");
    from = String(from || "auto");
    to = String(to || "");
    source = String(source || "");
    model = llmNormalizeModel(model);
    var isLiteMainModel = String(model || "").indexOf("flash-lite") >= 0;
    style = String(style || "natural");

    if (!text || !text.trim()) {
        return Response.success(text);
    }
    if (!to) {
        return Response.error("Chưa chọn ngôn ngữ đích");
    }

    // Without a key the engine reports it instead of silently translating with QT/Baidu.
    var apiKeys = readApiKeys();
    if (apiKeys.length === 0 && !(typeof llmHasDeepSeek === "function" && llmHasDeepSeek())) {
        return Response.error("Vui lòng thêm " + LLM_NAME + " API key trong cài đặt extension");
    }

    // The model can hand "auto-detected" text back untranslated; detect offline before Baidu fallback too.
    if (from === "auto") from = translationDetectLanguage(text) || "auto";

    if (!shouldUseProvider(source)) {
        var fallback = translateWithFallback(text, from, to, source);
        if (fallback.text) return Response.success(fallback.text);
        // Baidu does not cover every listed language; use the model instead.
    }

    var temperature = readNumber("temperature", 0.2, 0, 2);
    var maxOutputTokens = Math.round(readNumber("max_output_tokens", 16384, 256, 65536));
    var customInstruction = readBookCustomInstruction();
    var memoryContext = loadTranslationMemory(text, from, to, source);
    var bookId = memoryContext.bookId || readCurrentBookId();
    var ecoMode = readBoolean("free_tier_eco_mode", true);
    var learnMemory = !ecoMode && memoryContext.enabled && readBoolean("auto_translation_memory", false);
    var isLineAlignedToc = source === "tableOfContent" && text.indexOf("\n") >= 0;
    var inputForModel = text;
    var tocOriginalLines = null;
    var usedQtPolish = false;
    var qtDraftText = "";
    var qtIncludeRaw = false;

    var qtRawMode = "none"; // "none" | "inline" | "full"

    if (!isLineAlignedToc && source === "chapterContent" && to === "vi" && isChineseSource(text, from) && readBoolean("qt_polish_mode", false)) {
        var qtDraft = translateWithQt(text, from, to, source);
        if (qtDraft) {
            var origHan = Math.max(1, countChinese(text));
            var qtHanRatio = countChinese(qtDraft) / origHan;
            // Adaptive QT-Polish Gate: >25% sót Hán thì bỏ qua QT dịch thẳng nguyên văn; <=25% ưu tiên chú thích nội tuyến dòng sót Hán
            if (qtHanRatio <= 0.25) {
                usedQtPolish = true;
                qtDraftText = qtDraft;
                if (readBoolean("qt_polish_include_raw", false)) {
                    qtIncludeRaw = true;
                    qtRawMode = "full";
                } else if (qtHanRatio > 0) {
                    var inlineBuilt = buildSelectiveQtPolishInput(text, qtDraft);
                    if (inlineBuilt) {
                        inputForModel = inlineBuilt.text;
                        qtRawMode = inlineBuilt.mode;
                    } else if (qtHanRatio >= 0.15) {
                        usedQtPolish = false;
                        qtDraftText = "";
                        inputForModel = text;
                        qtRawMode = "none";
                    } else {
                        inputForModel = qtDraft;
                    }
                } else {
                    inputForModel = qtDraft;
                }
                if (qtRawMode === "full") {
                    inputForModel = "<raw_chinese>\n" + text + "\n</raw_chinese>\n\n<qt_draft>\n" + qtDraft + "\n</qt_draft>";
                }
            }
        }
    }

    var isStandaloneBookPrompt = Boolean(customInstruction &&
        (/^\s*<prompt[\s>]/i.test(customInstruction) || /<\/(?:prompt|role|instructions|constraints)>/i.test(customInstruction)));
    var rawSysPromptCfg = readConfig("system_prompt", "");
    var hasCustomSystemPrompt = Boolean(rawSysPromptCfg && rawSysPromptCfg.trim() !== translationDefaultSystemPrompt().trim());
    var useDedicatedQtTemplate = usedQtPolish && !isStandaloneBookPrompt && !hasCustomSystemPrompt;
    var effectiveMemoryPrompt = usedQtPolish
        ? buildQtPolishMemoryPrompt(memoryContext, inputForModel)
        : (memoryContext.rawFallbackPrompt || memoryContext.prompt);

    var systemInstruction = buildInstruction(
        text,
        from,
        to,
        source,
        style,
        customInstruction,
        source === "chapterContent" ? "" : effectiveMemoryPrompt,
        useDedicatedQtTemplate ? { enabled: true, includeRaw: qtIncludeRaw, rawMode: qtRawMode } : null
    );
    if (!isStandaloneBookPrompt && source === "chapterContent" && to === "vi" && isChineseSource(text, from)) {
        systemInstruction += "\n\n" + buildProsePolishExamples(isLiteMainModel);
    }
    var contextSuffix = "";
    var contextBridge = "";
    var curCh = 0;
    var isOldChapter = false;
    var relPromptBlock = "";
    if (source === "chapterContent" && bookId) {
        curCh = typeof llmExtractChapterNumber === "function" ? llmExtractChapterNumber(text) : 0;
        isOldChapter = typeof llmIsReTranslatingOldChapter === "function" ? llmIsReTranslatingOldChapter(bookId, curCh) : false;
        var storyState = typeof llmLoadStoryState === "function" ? llmLoadStoryState(bookId) : "";
        contextBridge = typeof llmLoadContextBridge === "function" ? llmLoadContextBridge(bookId) : "";
        if (!isOldChapter && storyState) {
            contextSuffix += "\n\n<story_state>\nTRẠNG THÁI MẠCH TRUYỆN & XƯNG HÔ HIỆN TẠI (chỉ dùng để bám ngữ cảnh, KHÔNG dịch lại; nếu tên riêng/thuật ngữ khác <glossary> bên dưới thì bắt buộc dùng theo <glossary>):\n" + storyState + "\n</story_state>";
        }
        if (!isOldChapter && contextBridge) {
            var bridgeForPrompt = contextBridge;
            if (isLiteMainModel && bridgeForPrompt.length > 280) {
                var sliceStart = bridgeForPrompt.length - 280;
                var sp = bridgeForPrompt.indexOf(" ", sliceStart);
                var nl = bridgeForPrompt.indexOf("\n", sliceStart);
                var cutAt = (nl >= sliceStart && nl < sliceStart + 40) ? nl + 1 : ((sp >= sliceStart && sp < sliceStart + 40) ? sp + 1 : sliceStart);
                bridgeForPrompt = bridgeForPrompt.substring(cutAt).trim();
            }
            if (bridgeForPrompt) {
                contextSuffix += "\n\n<previous_tail>\nĐOẠN CUỐI CHƯƠNG TRƯỚC (chỉ dùng để nối mạch văn & giọng điệu, KHÔNG lặp lại):\n" + bridgeForPrompt + "\n</previous_tail>";
            }
        }
        if (contextSuffix) systemInstruction += contextSuffix;
        if (effectiveMemoryPrompt) {
            systemInstruction += "\n\n<glossary>\n" + effectiveMemoryPrompt + "\n</glossary>";
        }
        if (!isStandaloneBookPrompt && to === "vi" && isChineseSource(text, from) && typeof llmBuildRelationshipPrompt === "function") {
            relPromptBlock = llmBuildRelationshipPrompt(bookId, text, qtDraftText, curCh, isOldChapter);
            if (relPromptBlock) systemInstruction += "\n\n" + relPromptBlock;
        }
    }
    var hardPronounTail = "";
    if (!isStandaloneBookPrompt && isChineseSource(text, from) && to === "vi") {
        if (source === "chapterContent") {
            hardPronounTail = "\n\n" + buildHardPronounLock(isLiteMainModel);
        } else if (source === "detail") {
            hardPronounTail = "\n\n" + buildCompactPronounLock();
        }
    }
    if (hardPronounTail) systemInstruction += hardPronounTail;

    if (isLineAlignedToc) {
        tocOriginalLines = text.replace(/\r\n/g, "\n").split("\n");
        var taggedLines = [];
        for (var tl = 0; tl < tocOriginalLines.length; tl++) {
            taggedLines.push("[L" + tl + "] " + tocOriginalLines[tl]);
        }
        inputForModel = taggedLines.join("\n");
        systemInstruction += "\n\nBẮT BUỘC GIỮ ĐÚNG ĐÁNH SỐ DÒNG: giữ nguyên tiền tố [L0], [L1], ... ở đầu mỗi dòng, không gộp dòng và không thêm/bớt dòng.";
    } else if (usedQtPolish && !useDedicatedQtTemplate) {
        systemInstruction = buildQtPolishInstruction(systemInstruction, qtIncludeRaw, Boolean(hardPronounTail), qtRawMode);
    }

    var result = requestTranslation(apiKeys, model, systemInstruction, inputForModel, temperature, maxOutputTokens, bookId, from, to, source, 55000, text, chapterDeadlineMs, false, qtDraftText);
    if (result.error) {
        if (typeof llmRecordError === "function") llmRecordError("TRANSLATE", result.error);
        return Response.error(result.error);
    }
    var finalText = isLineAlignedToc ? restoreLineTaggedOutput(result.text, tocOriginalLines) : result.text;

    // 1. Kiểm tra bản dịch còn nguyên văn HOẶC AI lười chép y nguyên bản QT thô (Echo-Guard)
    var needsMainRetry = translationIsUntranslated(finalText, text, from, to);
    var echoedQtDraft = !needsMainRetry && usedQtPolish && qtDraftText && isUneditedQtEcho(finalText, qtDraftText);
    if (needsMainRetry || echoedQtDraft) {
        var elapsedBeforeRetry = new Date().getTime() - chapterStartMs;
        if (elapsedBeforeRetry > CHAPTER_HARD_BUDGET_MS - 15000) {
            if (echoedQtDraft) {
                // Nếu chỉ bị giống QT mà hết thời gian thì giữ bản hiện có thay vì báo lỗi
            } else {
                var budgetRetryErr = LLM_NAME + " trả về bản dịch giống nguyên văn và không đủ thời gian thử lại.";
                if (typeof llmRecordError === "function") llmRecordError("RETRY", budgetRetryErr);
                return Response.error(budgetRetryErr);
            }
        } else {
            var retryMemPrompt = memoryContext.rawFallbackPrompt || memoryContext.prompt;
            var retryInstruction = buildInstruction(text, from, to, source, style, customInstruction, source === "chapterContent" ? "" : retryMemPrompt) +
                contextSuffix +
                (source === "chapterContent" && retryMemPrompt ? ("\n\n<glossary>\n" + retryMemPrompt + "\n</glossary>") : "") +
                hardPronounTail +
                "\n\nBẮT BUỘC: dịch toàn bộ văn bản sang " + translationLanguageName(to) +
                " bằng văn xuôi tiếng Việt mượt mà, tuyệt đối không chép lại nguyên văn hay văn convert thô.";
            if (isLineAlignedToc) {
                retryInstruction += "\n\nBẮT BUỘC GIỮ ĐÚNG ĐÁNH SỐ DÒNG: giữ nguyên tiền tố [L0], [L1], ... ở đầu mỗi dòng, không gộp dòng và không thêm/bớt dòng.";
            }
            var retryInput = isLineAlignedToc ? inputForModel : text;
            var retryTimeoutMs = Math.max(15000, Math.min(55000, CHAPTER_HARD_BUDGET_MS - elapsedBeforeRetry));
            var retryModel = (isLiteMainModel && typeof llmPickUpgradeRetryModel === "function") ? (llmPickUpgradeRetryModel(model, apiKeys) || model) : model;
            var retry = requestTranslation(apiKeys, retryModel, retryInstruction, retryInput, temperature, maxOutputTokens, bookId, from, to, source, retryTimeoutMs, text, chapterDeadlineMs, false, qtDraftText);
            if (retry.error) {
                if (!echoedQtDraft) {
                    if (typeof llmRecordError === "function") llmRecordError("RETRY", retry.error);
                    return Response.error(retry.error);
                }
            } else {
                var retryText = isLineAlignedToc ? restoreLineTaggedOutput(retry.text, tocOriginalLines) : retry.text;
                if (!translationIsUntranslated(retryText, text, from, to)) {
                    finalText = retryText;
                } else if (!echoedQtDraft) {
                    var untransErr = LLM_NAME + " trả về bản dịch vẫn giống nguyên văn. Hãy thử lại hoặc đổi model.";
                    if (typeof llmRecordError === "function") llmRecordError("UNTRANSLATED", untransErr);
                    return Response.error(untransErr);
                }
            }
            learnMemory = false;
        }
    }

    // 1b. Kiểm tra lọt đại từ tiếng Việt bị cấm sau khi dịch (ưu tiên vá theo từng dòng vi phạm để tiết kiệm 85-90% token)
    var beforePostFixes = finalText;
    if (hardPronounTail && source === "chapterContent" && to === "vi" && isChineseSource(text, from)) {
        var leakCount = countForbiddenVietnamesePronouns(finalText);
        if (leakCount >= 1) {
            var elapsedBeforePronoun = new Date().getTime() - chapterStartMs;
            if (elapsedBeforePronoun <= CHAPTER_HARD_BUDGET_MS - 18000) {
                var pTimeout = Math.max(15000, Math.min(45000, CHAPTER_HARD_BUDGET_MS - elapsedBeforePronoun));
                var pLines = String(finalText).replace(/\r\n/g, "\n").split("\n");
                var pLeakLines = 0;
                var pLeakChars = 0;
                for (var pli = 0; pli < pLines.length; pli++) {
                    if (countForbiddenVietnamesePronouns(pLines[pli]) > 0) {
                        pLeakLines++;
                        pLeakChars += pLines[pli].length;
                    }
                }
                if (pLeakLines > 0 && pLeakLines <= 15 && ((pLines.length >= 3 && pLeakChars <= finalText.length * 0.75) || (leakCount < 3 && pLines.length >= 1))) {
                    var linePatch = repairLeakedPronounLines(
                        model,
                        apiKeys,
                        finalText,
                        to,
                        memoryContext.enabled ? memoryContext.compactPrompt : "",
                        maxOutputTokens,
                        bookId,
                        Math.min(25000, pTimeout),
                        chapterDeadlineMs
                    );
                    if (linePatch && linePatch.text) {
                        var patchLeaks = countForbiddenVietnamesePronouns(linePatch.text);
                        if (patchLeaks < leakCount) {
                            finalText = linePatch.text;
                            if (typeof llmRecordError === "function") {
                                llmRecordError("PRONOUN_FIX", "Đã vá " + (linePatch.fixedCount || pLeakLines) + " dòng lọt đại từ (" + leakCount + " -> " + patchLeaks + ")");
                            }
                        }
                    }
                } else if (leakCount >= 3) {
                    var pRetryInst = systemInstruction +
                        "\n\nCẢNH BÁO QUAN TRỌNG: Bản dịch trước bị lọt " + leakCount + " đại từ tiếng Việt bị cấm (tôi/tớ/cậu/chị/em/anh/em/chú/cháu/bác/cháu/anh ấy/cô ấy/chúng tôi/các bạn...). " +
                        "BẮT BUỘC dịch lại sạch 100% theo <hard_pronoun_lock>: 我=ta, 你=ngươi, 您=ngài, 他=hắn, 她=nàng/cô (tuyệt đối KHÔNG tự đổi sang chị/em, anh/em, chú/cháu, bác/cháu).";
                    var pRetryModel = (isLiteMainModel && typeof llmPickUpgradeRetryModel === "function") ? (llmPickUpgradeRetryModel(model, apiKeys) || model) : model;
                    var pRetry = requestTranslation(apiKeys, pRetryModel, pRetryInst, inputForModel, temperature, maxOutputTokens, bookId, from, to, source, pTimeout, text, chapterDeadlineMs, true, qtDraftText);
                    if (!pRetry.error && pRetry.text && !translationIsUntranslated(pRetry.text, text, from, to)) {
                        var retryLeaks = countForbiddenVietnamesePronouns(pRetry.text);
                        if (retryLeaks < leakCount) {
                            finalText = pRetry.text;
                            if (typeof llmRecordError === "function") {
                                llmRecordError("PRONOUN_FIX", "Đã dịch lại để sửa lọt đại từ (" + leakCount + " -> " + retryLeaks + ")");
                            }
                        }
                    }
                }
            }
        }
    }

    // 2. Xử lý các dòng bị đánh dấu [RETRY] TRƯỚC bước sửa sót chữ Hán để tránh rò rỉ [RETRY]
    if (hasRetryMarker(finalText)) {
        var elapsedBeforeMarker = new Date().getTime() - chapterStartMs;
        var leftForMarker = CHAPTER_HARD_BUDGET_MS - elapsedBeforeMarker;
        if (leftForMarker >= 12000) {
            var markerTimeout = Math.min(30000, leftForMarker);
            finalText = repairRetryMarkerLines(
                model,
                apiKeys,
                finalText,
                text,
                to,
                memoryContext.enabled ? memoryContext.compactPrompt : "",
                maxOutputTokens,
                bookId,
                markerTimeout,
                chapterDeadlineMs
            );
        } else {
            finalText = finalText.replace(/(?:\[|\u3010)\s*RETRY\s*(?:\]|\u3011)/gi, "").trim();
        }
    }

    // 3. Sửa sót chữ Hán: vá mảnh ngắn <= 4 chữ bằng QT offline 0-token trước, rồi gọi AI sửa sạch mọi chữ Hán còn sót
    if (readBoolean("retry_untranslated_chinese", true) && !translationWritesHan(to) && isChineseSource(text, from) && countChinese(finalText) > 0) {
        finalText = repairSmallChineseWithQt(finalText, to, 4, false);
    }
    var elapsedAfterMain = new Date().getTime() - chapterStartMs;
    var leftForRepair = CHAPTER_HARD_BUDGET_MS - elapsedAfterMain;
    if (shouldRepairChinese(finalText, text, from, to) && leftForRepair >= 8000) {
        var repairTimeout = Math.min(25000, leftForRepair);
        var repairedCh = repairRemainingChinese(model, apiKeys, finalText, to, memoryContext.enabled ? memoryContext.compactPrompt : "", maxOutputTokens, bookId, repairTimeout, chapterDeadlineMs);
        var sanitizedCh = sanitizeTranslationOutput(repairedCh, text, to);
        if (sanitizedCh) finalText = sanitizedCh;
    }
    if (readBoolean("retry_untranslated_chinese", true) && !translationWritesHan(to) && isChineseSource(text, from) && countChinese(finalText) > 0) {
        var beforeQtTail = finalText;
        finalText = repairSmallChineseWithQt(finalText, to, 0, true);
        if (countChinese(finalText) > 0) {
            finalText = repairRemainingChineseWithBaidu(finalText, to, chapterDeadlineMs);
        }
        if (finalText !== beforeQtTail) {
            var sanitizedTail = sanitizeTranslationOutput(finalText, text, to);
            finalText = sanitizedTail || beforeQtTail;
        }
    }

    if (!isLineAlignedToc && finalText !== beforePostFixes) {
        finalText = dedupConsecutiveRepetitions(finalText, text);
    }

    if (source === "chapterContent" && to === "vi" && isChineseSource(text, from) && memoryContext.bookLocked) {
        finalText = repairDuplicatedSyllableNames(finalText, text, qtDraftText, memoryContext.bookLocked);
    }

    if (source === "chapterContent" && to === "vi") {
        var qtRefForRepair = qtDraftText;
        if (!qtRefForRepair && isChineseSource(text, from) && hasPotentialCorruptedViToken(finalText, text)) {
            qtRefForRepair = translateWithQt(text, from, to, source);
        }
        finalText = repairCorruptedVietnameseTokens(finalText, text, qtRefForRepair, memoryContext);
    }

    if (source === "chapterContent" && contextBridge) {
        finalText = stripLeadingContextEcho(finalText, contextBridge, qtDraftText);
    }

    if (source === "chapterContent" && bookId && to === "vi" && isChineseSource(text, from)) {
        qtPromotePendingTerms(bookId, text);
    }

    if (!String(finalText || "").trim()) {
        var emptyOutErr = LLM_NAME + " trả về bản dịch rỗng sau khi hậu xử lý.";
        if (typeof llmRecordError === "function") llmRecordError("EMPTY_OUTPUT", emptyOutErr);
        return Response.error(emptyOutErr);
    }

    if (source === "chapterContent" && bookId && !isOldChapter && typeof llmSaveContextBridge === "function" &&
        String(finalText || "").trim().length >= 250 && !translationIsUntranslated(finalText, text, from, to)) {
        llmSaveContextBridge(bookId, finalText);
    }
    if (source === "chapterContent" && bookId && !isOldChapter && curCh > 0 && typeof llmSaveMaxChapter === "function" &&
        String(finalText || "").trim().length >= 250 && !translationIsUntranslated(finalText, text, from, to)) {
        llmSaveMaxChapter(bookId, curCh);
    }

    // Ngân sách thời gian tổng: nếu bước dịch chính đã mất >55s hoặc chương quá ngắn (<250 ký tự) thì bỏ qua bước phụ cuối chương
    var elapsedBeforePost = new Date().getTime() - chapterStartMs;
    var allowPostSteps = elapsedBeforePost < CHAPTER_SOFT_BUDGET_MS && String(finalText || "").trim().length >= 250;

    var usedContextSync = false;
    var wantMemSync = Math.round(readNumber("deepseek_memory_interval", 4, 0, 100)) > 0;
    if (allowPostSteps && source === "chapterContent" && bookId && typeof llmDeepSeekSyncContextAndMemory === "function" &&
        (readBoolean("use_context_bridge", true) || wantMemSync) && (!isOldChapter || wantMemSync)) {
        var sourceName = isChineseSource(text, from) ? translationLanguageName("zh") : translationLanguageName(from);
        var targetName = translationLanguageName(to);
        var syncBudgetMs = Math.max(8000, Math.min(25000, CHAPTER_HARD_BUDGET_MS - elapsedBeforePost));
        var syncRes = llmDeepSeekSyncContextAndMemory(bookId, text, finalText, sourceName, targetName, memoryContext.compactPrompt || "", syncBudgetMs, apiKeys, model, chapterDeadlineMs, curCh, isOldChapter);
        if (syncRes && syncRes.memory && syncRes.memory.length > 0 && memoryContext.enabled) {
            persistTranslationMemory(memoryContext, text, syncRes.memory);
        }
        if (syncRes && syncRes.mode && syncRes.mode !== "off") {
            usedContextSync = true;
        }
    }

    if (allowPostSteps && !usedContextSync && learnMemory) {
        var learnedItems = extractTranslationMemory(model, apiKeys, text, finalText, from, to, memoryContext.compactPrompt || "", bookId, chapterDeadlineMs);
        persistTranslationMemory(memoryContext, text, learnedItems);
    }

    return Response.success(finalText);
}

var TRUNC_STOPWORDS = {
    "ta": 1, "ngươi": 1, "ngài": 1, "hắn": 1, "nàng": 1, "bọn": 1, "chúng": 1, "các": 1,
    "một": 1, "hai": 1, "không": 1, "chẳng": 1, "chưa": 1, "đã": 1, "đang": 1, "sẽ": 1,
    "vẫn": 1, "cũng": 1, "đều": 1, "rất": 1, "quá": 1, "lại": 1, "liền": 1, "bèn": 1,
    "mới": 1, "chỉ": 1, "còn": 1, "hay": 1, "hoặc": 1, "nhưng": 1, "vì": 1, "nên": 1,
    "nếu": 1, "thì": 1, "của": 1, "cho": 1, "với": 1, "trong": 1, "ngoài": 1, "trên": 1,
    "dưới": 1, "trước": 1, "sau": 1, "này": 1, "kia": 1, "đó": 1, "thế": 1, "vậy": 1,
    "như": 1, "được": 1, "phải": 1, "biết": 1, "thấy": 1, "nhìn": 1, "nói": 1, "người": 1, "mình": 1
};

function detectChapterTruncation(translated, original, qtDraft, from, to, source) {
    if (source !== "chapterContent" || to !== "vi") return "";
    if (!isChineseSource(original, from)) return "";
    var origStr = String(original || "").trim();
    var outStr = String(translated || "").trim();
    var hanCount = countChinese(origStr);
    if (hanCount < 20) return "";
    if (/(.)\1{19,}/.test(origStr)) {
        return outStr.length < Math.floor(hanCount * 0.9) ? "short_ratio" : "";
    }
    if (hanCount < 80) {
        return outStr.length < Math.floor(hanCount * 0.9) ? "short_ratio" : "";
    }
    if (/[。！？…~”"’'」』】\]）》.!?]\s*$/.test(origStr) && /[,、;:\-]\s*$/.test(outStr)) {
        return "dangling_end";
    }
    if (hanCount < 300) {
        return (hanCount >= 120 && outStr.length < Math.floor(hanCount * 1.45)) ? "short_ratio" : "";
    }

    var qtRef = String(qtDraft || "").trim() || translateWithQt(origStr, from, to, source);
    var qtRefValid = Boolean(qtRef && qtRef.length >= Math.floor(hanCount * 1.8));
    if (qtRefValid) {
        if (outStr.length < Math.floor(qtRef.length * 0.65)) return "short_ratio";
    } else {
        if (outStr.length < Math.floor(hanCount * 1.95)) return "short_ratio";
    }

    if (hanCount >= 350 && typeof Qt !== "undefined" && Qt && typeof Qt.translate === "function") {
        var origLines = origStr.replace(/\r\n?/g, "\n").split("\n");
        var nonEmptyOrig = [];
        for (var oi = 0; oi < origLines.length; oi++) {
            var ol = origLines[oi].trim();
            if (ol) nonEmptyOrig.push(ol);
        }
        if (nonEmptyOrig.length >= 6) {
            var tailParts = [];
            var tailHan = 0;
            var maxTailHan = Math.max(120, Math.floor(hanCount * 0.28));
            for (var ti = nonEmptyOrig.length - 1; ti >= 0; ti--) {
                var lineHan = countChinese(nonEmptyOrig[ti]);
                if (tailParts.length > 0 && tailHan + lineHan > maxTailHan) break;
                tailParts.unshift(nonEmptyOrig[ti]);
                tailHan += lineHan;
                if (tailHan >= 100) break;
            }
            var rawTail = tailParts.join("\n");
            var qtTail = "";
            try {
                var qtTailRes = Qt.translate(rawTail, "vi", { convert_simplified: true, first_capitalize: true });
                qtTail = qtTailRes && qtTailRes.translateText ? String(qtTailRes.translateText).trim() : "";
            } catch (eQtTail) {}
            if (qtTail && qtTail.length >= Math.floor(Math.max(1, countChinese(rawTail)) * 1.8)) {
                var rawWords = translationCompareWords(qtTail);
                var kwSeen = {};
                var tailKeywords = [];
                for (var wi = 0; wi < rawWords.length; wi++) {
                    var w = rawWords[wi];
                    if (!TRUNC_STOPWORDS[w] && !kwSeen[w]) {
                        kwSeen[w] = true;
                        tailKeywords.push(w);
                    }
                }
                if (tailKeywords.length >= 8) {
                    var outTailLen = Math.max(1400, Math.floor(outStr.length * 0.30));
                    var outTail = outStr.substring(Math.max(0, outStr.length - outTailLen)).toLowerCase();
                    var matched = 0;
                    for (var ki = 0; ki < tailKeywords.length; ki++) {
                        if (outTail.indexOf(tailKeywords[ki]) >= 0) matched++;
                    }
                    var outParas = outStr.split(/\n+/);
                    var nonEmptyOut = 0;
                    for (var opi = 0; opi < outParas.length; opi++) {
                        if (outParas[opi].trim()) nonEmptyOut++;
                    }
                    var hasDeficit = (qtRefValid ? (outStr.length < Math.floor(qtRef.length * 0.88)) : (outStr.length < Math.floor(hanCount * 2.75))) ||
                        (nonEmptyOut < Math.floor(nonEmptyOrig.length * 0.80));
                    if (hasDeficit && (matched / tailKeywords.length) < 0.12) {
                        return "missing_tail";
                    }
                }
            }
        }
    }
    return "";
}

function isSuspiciouslyTruncated(translated, original, from, to, source, qtDraft) {
    return Boolean(detectChapterTruncation(translated, original, qtDraft || "", from, to, source));
}

// Returns { text, keyIndex, error }.
function requestTranslation(apiKeys, model, systemInstruction, text, temperature, maxOutputTokens, bookId, from, to, source, timeoutMs, rawOriginal, deadlineMs, disableDeepSeekRescue, qtDraft) {
    var checkOriginal = rawOriginal || text;
    var reqTimeout = timeoutMs || 55000;
    var reqNow = new Date().getTime();
    var canRescue = !disableDeepSeekRescue &&
        (typeof llmReadBoolConfig === "function" ? llmReadBoolConfig("deepseek_rescue_fallback", true) : true) &&
        typeof llmHasDeepSeek === "function" && llmHasDeepSeek();
    var gemDeadline = (canRescue && deadlineMs && (Number(deadlineMs) - reqNow) > 50000)
        ? (Number(deadlineMs) - 35000)
        : deadlineMs;
    var gemTimeout = canRescue ? Math.min(reqTimeout, 45000) : reqTimeout;
    var result = llmRequest(
        apiKeys,
        llmBuildBody(model, systemInstruction, text, {
            temperature: temperature,
            maxTokens: maxOutputTokens,
            bookId: bookId,
            canRescue: canRescue
        }),
        gemTimeout,
        gemDeadline
    );
    function buildRescueBudget(rescueModelName) {
        var defaultDsModel = typeof llmReadConfig === "function" ? llmReadConfig("deepseek_model", DS_DEFAULT_MODEL) : DS_DEFAULT_MODEL;
        var hasTwoDsModels = Boolean(rescueModelName && rescueModelName !== defaultDsModel);
        var minRescueMs = hasTwoDsModels ? 70000 : 55000;
        var nowR = new Date().getTime();
        var hardCeiling = Number(deadlineMs || 0) > 0 ? (Number(deadlineMs) + 10000) : (nowR + minRescueMs);
        return {
            timeout: Math.max(reqTimeout, minRescueMs),
            deadlineMs: Math.min(hardCeiling, Math.max(Number(deadlineMs || 0), nowR + minRescueMs))
        };
    }
    if (result.error) {
        if (!disableDeepSeekRescue && typeof llmShouldDeepSeekRescue === "function" && llmShouldDeepSeekRescue(result.error, result.finishReason)) {
            var rescueModel = typeof llmReadConfig === "function" ? llmReadConfig("deepseek_rescue_model", "") : "";
            var rescueBudget = buildRescueBudget(rescueModel);
            var rescue = llmDeepSeekRequest(
                systemInstruction,
                text,
                { temperature: temperature, maxTokens: maxOutputTokens, model: rescueModel || undefined, deadlineMs: rescueBudget.deadlineMs },
                rescueBudget.timeout
            );
            if (!rescue.error && (rescue.finishReason === "length" || rescue.finishReason === "max_tokens")) {
                return {
                    text: "",
                    keyIndex: -1,
                    error: "Bản dịch cứu hộ DeepSeek bị cắt vì vượt số token đầu ra tối đa. Hãy tăng giới hạn này trong cài đặt."
                };
            }
            if (!rescue.error && rescue.text) {
                var rescuedText = sanitizeTranslationOutput(
                    parseTranslationResult(stripOuterCodeFence(rescue.text), false).translation,
                    checkOriginal,
                    to
                );
                if (rescuedText) {
                    var rescueTrunc = detectChapterTruncation(rescuedText, checkOriginal, qtDraft, from, to, source);
                    if (rescueTrunc) {
                        return { text: "", keyIndex: -1, error: rescueTrunc };
                    }
                    if (typeof llmRecordError === "function") {
                        llmRecordError("RESCUE", "DeepSeek cứu hộ thành công sau lỗi: " + result.error);
                    }
                    return { text: rescuedText, keyIndex: -1, error: "" };
                }
            }
            return {
                text: "",
                keyIndex: result.keyIndex,
                error: result.error + " | Cứu hộ DeepSeek thất bại: " + (rescue.error || "trả về bản dịch rỗng sau khi lọc")
            };
        }
        return { text: "", keyIndex: result.keyIndex, error: result.error };
    }
    // A cut-off chapter would be cached as a finished translation; try DeepSeek rescue (non-thinking) first!
    if (result.finishReason === "length" || result.finishReason === "max_tokens") {
        if (!disableDeepSeekRescue && typeof llmShouldDeepSeekRescue === "function" && llmShouldDeepSeekRescue("max_tokens", "max_tokens")) {
            var rescueModelMt = typeof llmReadConfig === "function" ? llmReadConfig("deepseek_rescue_model", "") : "";
            var rescueBudgetMt = buildRescueBudget(rescueModelMt);
            var rescueMt = llmDeepSeekRequest(
                systemInstruction,
                text,
                { temperature: temperature, maxTokens: maxOutputTokens, model: rescueModelMt || undefined, deadlineMs: rescueBudgetMt.deadlineMs },
                rescueBudgetMt.timeout
            );
            if (!rescueMt.error && rescueMt.text && rescueMt.finishReason !== "length" && rescueMt.finishReason !== "max_tokens") {
                var rescuedMtText = sanitizeTranslationOutput(
                    parseTranslationResult(stripOuterCodeFence(rescueMt.text), false).translation,
                    checkOriginal,
                    to
                );
                if (rescuedMtText) {
                    var rescueMtTrunc = detectChapterTruncation(rescuedMtText, checkOriginal, qtDraft, from, to, source);
                    if (rescueMtTrunc) {
                        return { text: "", keyIndex: -1, error: rescueMtTrunc };
                    }
                    return { text: rescuedMtText, keyIndex: -1, error: "" };
                }
            }
        }
        return {
            text: "",
            keyIndex: result.keyIndex,
            error: "Bản dịch bị cắt vì vượt số token đầu ra tối đa. Hãy tăng giới hạn này hoặc giảm mức suy luận trong cài đặt."
        };
    }
    if (!result.text) {
        return {
            text: "",
            keyIndex: result.keyIndex,
            error: result.finishReason
                ? LLM_NAME + " không thể dịch: " + result.finishReason
                : LLM_NAME + " không trả về bản dịch"
        };
    }
    var translation = sanitizeTranslationOutput(
        parseTranslationResult(stripOuterCodeFence(result.text), false).translation,
        checkOriginal,
        to
    );
    if (!translation) return { text: "", keyIndex: result.keyIndex, error: LLM_NAME + " không trả về bản dịch hợp lệ" };

    // Truncation Guard: luôn đối chiếu với nguyên văn gốc (kể cả khi bật QT-Polish)
    var truncReason = detectChapterTruncation(translation, checkOriginal, qtDraft, from, to, source);
    if (truncReason) {
        var antiTruncNote = "\n\nCẢNH BÁO QUAN TRỌNG: Bản dịch trước bị DỪNG SỚM và MẤT ĐOẠN CUỐI CHƯƠNG (" + truncReason +
            "). BẮT BUỘC dịch/biên tập ĐẦY ĐỦ 100% đến tận câu cuối cùng của văn bản đầu vào, tuyệt đối không bỏ sót đoạn kết.";
        if (!disableDeepSeekRescue && typeof llmShouldDeepSeekRescue === "function" && llmShouldDeepSeekRescue("truncated", "max_tokens")) {
            var rescueModelTr = typeof llmReadConfig === "function" ? llmReadConfig("deepseek_rescue_model", "") : "";
            var rescueBudgetTr = buildRescueBudget(rescueModelTr);
            var rescueTr = llmDeepSeekRequest(
                systemInstruction + antiTruncNote,
                text,
                { temperature: temperature, maxTokens: maxOutputTokens, model: rescueModelTr || undefined, deadlineMs: rescueBudgetTr.deadlineMs },
                rescueBudgetTr.timeout
            );
            if (!rescueTr.error && rescueTr.text && rescueTr.finishReason !== "length" && rescueTr.finishReason !== "max_tokens") {
                var rescuedTrText = sanitizeTranslationOutput(
                    parseTranslationResult(stripOuterCodeFence(rescueTr.text), false).translation,
                    checkOriginal,
                    to
                );
                if (rescuedTrText && !detectChapterTruncation(rescuedTrText, checkOriginal, qtDraft, from, to, source)) {
                    if (typeof llmRecordError === "function") {
                        llmRecordError("RESCUE", "Đã cứu hộ bản dịch bị cụt sớm (" + translation.length + " -> " + rescuedTrText.length + " ký tự)");
                    }
                    return { text: rescuedTrText, keyIndex: -1, error: "" };
                }
            }
        }
        var truncNow = new Date().getTime();
        var truncRem = deadlineMs ? (Number(deadlineMs) - truncNow) : reqTimeout;
        if (truncRem >= 18000) {
            var truncRetryModel = (String(model || "").indexOf("flash-lite") >= 0 && typeof llmPickUpgradeRetryModel === "function")
                ? (llmPickUpgradeRetryModel(model, apiKeys) || model)
                : model;
            var gemRetryTr = llmRequest(
                apiKeys,
                llmBuildBody(truncRetryModel, systemInstruction + antiTruncNote, text, {
                    temperature: temperature,
                    maxTokens: maxOutputTokens,
                    bookId: bookId
                }),
                Math.min(reqTimeout, truncRem),
                deadlineMs
            );
            if (!gemRetryTr.error && gemRetryTr.text && gemRetryTr.finishReason !== "length" && gemRetryTr.finishReason !== "max_tokens") {
                var retriedTrText = sanitizeTranslationOutput(
                    parseTranslationResult(stripOuterCodeFence(gemRetryTr.text), false).translation,
                    checkOriginal,
                    to
                );
                if (retriedTrText && !detectChapterTruncation(retriedTrText, checkOriginal, qtDraft, from, to, source)) {
                    if (typeof llmRecordError === "function") {
                        llmRecordError("TRUNC_FIX", "Đã dịch bù đoạn cuối chương bị thiếu (" + translation.length + " -> " + retriedTrText.length + " ký tự)");
                    }
                    return { text: retriedTrText, keyIndex: gemRetryTr.keyIndex, error: "" };
                }
            }
        }
        // Chặn lưu bản dịch bị mất đoạn cuối / cụt sớm vào cache để vBook tự động thử lại
        return {
            text: "",
            keyIndex: result.keyIndex,
            error: "Bản dịch bị thiếu đoạn cuối chương (" + translation.length + " ký tự). Vui lòng thử lại."
        };
    }
    return { text: translation, keyIndex: result.keyIndex, error: "" };
}

function shouldUseProvider(source) {
    if (source === "tableOfContent") return readBoolean("translate_table_of_content", false);
    if (source === "detail") return readBoolean("translate_detail", false);
    if (source === "discovery") return readBoolean("translate_discovery", false);
    return true;
}

function translateWithFallback(text, from, to, source) {
    var qtText = "";
    if (readBoolean("use_qt_fallback", true)) {
        qtText = translateWithQt(text, from, to, source);
        // QT leaves words missing from its dictionaries in Chinese; prefer Baidu for those
        // and keep the partial QT result only if Baidu fails.
        if (qtText && !containsChinese(qtText)) {
            return { text: qtText, error: "" };
        }
    }

    var baiduResult = baiduTranslateText(text, from, to);
    if (baiduResult.text) {
        return { text: baiduResult.text, error: "" };
    }
    if (qtText) return { text: qtText, error: "" };
    return { text: "", error: baiduResult.error || "Không thể dịch bằng Baidu" };
}

function translateWithQt(text, from, to, source) {
    if (to !== "vi") return "";
    if (!isChineseSource(text, from)) return "";

    var raw = String(text || "");
    var nl = raw.indexOf("\n");
    var firstLine = (nl >= 0 ? raw.substring(0, nl) : raw).trim();
    var hasChapterHeader = source === "chapterContent" &&
        /^(?:第[\s\u3000]*[0-9零〇一二两兩三四五六七八九十百千万萬亿億廿卅卌]+[\s\u3000]*[章卷集节節幕回折部篇]|[0-9]{1,5}[\s.、:：\-—])/.test(firstLine);

    try {
        var result = Qt.translate(raw, to, {
            source: source,
            convert_simplified: true,
            chapter_name: source === "tableOfContent",
            first_line_chapter_name: hasChapterHeader,
            first_capitalize: true
        });
        var translated = result && result.translateText ? String(result.translateText).trim() : "";
        return translated && translated !== raw.trim() ? translated : "";
    } catch (e) {
        return "";
    }
}

function buildSelectiveQtPolishInput(rawText, qtDraft) {
    var rawNorm = String(rawText || "").replace(/\r\n?/g, "\n").trim();
    var qtNorm = String(qtDraft || "").replace(/\r\n?/g, "\n").trim();
    if (!containsChinese(qtNorm)) {
        return { text: qtDraft, mode: "none" };
    }
    var rawLines = rawNorm.split("\n");
    var qtLines = qtNorm.split("\n");
    if (rawLines.length !== qtLines.length) {
        var rawParas = rawNorm.split(/\n+/);
        var qtParas = qtNorm.split(/\n+/);
        if (rawParas.length === qtParas.length) {
            rawLines = rawParas;
            qtLines = qtParas;
        } else {
            var mismatchRatio = countChinese(qtNorm) / Math.max(1, countChinese(rawNorm));
            if (mismatchRatio >= 0.15) return null;
            return { text: qtDraft, mode: "none" };
        }
    }
    var replacedRawChars = 0;
    var outLines = [];
    for (var i = 0; i < qtLines.length; i++) {
        var qLine = qtLines[i];
        var qHan = countChinese(qLine);
        if (qHan > 0 && rawLines[i]) {
            var cleanRaw = String(rawLines[i]).trim();
            var rHan = countChinese(cleanRaw);
            if (rHan > 0 && (qHan >= 6 || (qHan / rHan) >= 0.30)) {
                replacedRawChars += cleanRaw.length;
                outLines.push(cleanRaw);
                continue;
            }
        }
        outLines.push(qLine);
    }
    if (replacedRawChars === 0) return { text: qtDraft, mode: "none" };
    if (replacedRawChars > rawNorm.length * 0.65) return null;
    return { text: outLines.join("\n"), mode: "mixed" };
}

function buildQtPolishMemoryPrompt(memoryContext, modelInput) {
    if (!memoryContext) return "";
    var hasEntries = Boolean(memoryContext.entries && memoryContext.entries.length > 0);
    var qtBookEntries = memoryContext.qtBookEntries || [];
    var qtBookTargets = memoryContext.qtBookTargets || [];
    if (!hasEntries && qtBookEntries.length === 0 && qtBookTargets.length === 0) {
        return memoryContext.prompt || "";
    }
    var inputStr = String(modelInput || "");
    var inputLower = inputStr.toLowerCase();
    var lines = [];
    var lockedTargets = [];
    var lockedSeen = {};
    var handledRawSrc = {};
    var chars = 0;
    var qtProbes = 0;

    function pushLockedTarget(t) {
        var clean = String(t || "").trim();
        if (!clean || lockedSeen[clean]) return;
        lockedSeen[clean] = true;
        lockedTargets.push(clean);
    }

    function probeQtForm(rawSrc) {
        if (!rawSrc || qtProbes >= 80 || typeof Qt === "undefined" || !Qt || typeof Qt.translate !== "function") return "";
        qtProbes++;
        var qtForm = "";
        try {
            var qr = Qt.translate(rawSrc, "vi", { convert_simplified: true, first_capitalize: false });
            qtForm = qr && qr.translateText ? oneLine(qr.translateText) : "";
            if (qtForm && inputLower.indexOf(qtForm.toLowerCase()) < 0) {
                var qrCap = Qt.translate(rawSrc, "vi", { convert_simplified: true, person_name: true, first_capitalize: true });
                var qtFormCap = qrCap && qrCap.translateText ? oneLine(qrCap.translateText) : "";
                if (qtFormCap && inputLower.indexOf(qtFormCap.toLowerCase()) >= 0) qtForm = qtFormCap;
            }
        } catch (eQt) {}
        return qtForm;
    }

    var entries = memoryContext.entries || [];
    for (var i = 0; i < entries.length; i++) {
        var e = entries[i];
        if (e.rawSource) handledRawSrc[e.rawSource] = true;
        var rawInInput = e.rawSource && inputStr.indexOf(e.rawSource) >= 0;
        var exactMatch = inputStr.indexOf(e.target) >= 0;
        var ciMatch = inputLower.indexOf(e.target.toLowerCase()) >= 0;

        var line = "";
        if (!rawInInput && exactMatch && !e.note) {
            pushLockedTarget(e.target);
            continue;
        } else if (!rawInInput && ciMatch && !exactMatch && !e.note) {
            var ciIdx = inputLower.indexOf(e.target.toLowerCase());
            var actualInDraft = inputStr.substring(ciIdx, ciIdx + e.target.length);
            line = "- " + actualInDraft + " => " + e.target + " [" + e.kind + "]";
        } else if (!rawInInput && (exactMatch || ciMatch) && e.note) {
            line = "- " + e.target + " [" + e.kind + "] — " + e.note;
        } else if (!rawInInput && !ciMatch) {
            var qtForm = probeQtForm(e.rawSource);
            if (qtForm && qtForm.toLowerCase() !== e.target.toLowerCase() && inputLower.indexOf(qtForm.toLowerCase()) >= 0) {
                line = "- " + qtForm + " (gốc: " + e.rawSource + ") => " + e.target + " [" + e.kind + "]";
            } else {
                line = "- " + e.displaySource + " => " + e.target + " [" + e.kind + "]";
            }
            if (e.note) line += " — " + e.note;
        } else {
            line = "- " + e.displaySource + " => " + e.target + " [" + e.kind + "]";
            if (e.note) line += " — " + e.note;
        }

        if (line.length > MAX_MEMORY_LINE_CHARS) line = line.substring(0, MAX_MEMORY_LINE_CHARS - 3) + "...";
        if (chars + line.length > MAX_MEMORY_PROMPT_CHARS && lines.length > 0) break;
        lines.push(line);
        chars += line.length + 1;
    }

    for (var qei = 0; qei < qtBookEntries.length; qei++) {
        var qe = qtBookEntries[qei];
        if (!qe || !qe.src || !qe.tgt || handledRawSrc[qe.src]) continue;
        handledRawSrc[qe.src] = true;
        var qRawIn = inputStr.indexOf(qe.src) >= 0;
        var qExact = inputStr.indexOf(qe.tgt) >= 0;
        var qCi = inputLower.indexOf(qe.tgt.toLowerCase()) >= 0;
        var qLine = "";
        if (!qRawIn && qExact) {
            pushLockedTarget(qe.tgt);
            continue;
        } else if (!qRawIn && qCi && !qExact) {
            var qCiIdx = inputLower.indexOf(qe.tgt.toLowerCase());
            var qActual = inputStr.substring(qCiIdx, qCiIdx + qe.tgt.length);
            qLine = "- " + qActual + " => " + qe.tgt + " [" + (qe.kind || "name") + "]";
        } else if (qRawIn) {
            qLine = "- " + oneLine(qe.src) + " => " + qe.tgt + " [" + (qe.kind || "name") + "]";
        } else {
            var qForm = probeQtForm(qe.src);
            if (qForm && qForm.toLowerCase() !== qe.tgt.toLowerCase() && inputLower.indexOf(qForm.toLowerCase()) >= 0) {
                qLine = "- " + qForm + " (gốc: " + oneLine(qe.src) + ") => " + qe.tgt + " [" + (qe.kind || "name") + "]";
            } else {
                pushLockedTarget(qe.tgt);
                continue;
            }
        }
        if (qLine.length > MAX_MEMORY_LINE_CHARS) qLine = qLine.substring(0, MAX_MEMORY_LINE_CHARS - 3) + "...";
        if (chars + qLine.length > MAX_MEMORY_PROMPT_CHARS && lines.length > 0) break;
        lines.push(qLine);
        chars += qLine.length + 1;
    }

    for (var qi = 0; qi < qtBookTargets.length; qi++) {
        var qtTgt = String(qtBookTargets[qi] || "").trim();
        if (qtTgt && inputLower.indexOf(qtTgt.toLowerCase()) >= 0) {
            pushLockedTarget(qtTgt);
        }
    }

    if (containsChinese(inputStr) && memoryContext.bookLocked) {
        for (var bSrc in memoryContext.bookLocked) {
            if (!Object.prototype.hasOwnProperty.call(memoryContext.bookLocked, bSrc)) continue;
            if (handledRawSrc[bSrc] || !containsChinese(bSrc) || inputStr.indexOf(bSrc) < 0) continue;
            var bTgt = oneLine(memoryContext.bookLocked[bSrc]);
            if (!bTgt || containsChinese(bTgt)) continue;
            var bLine = "- " + oneLine(bSrc) + " => " + bTgt + " [name]";
            if (bLine.length > MAX_MEMORY_LINE_CHARS) bLine = bLine.substring(0, MAX_MEMORY_LINE_CHARS - 3) + "...";
            if (chars + bLine.length > MAX_MEMORY_PROMPT_CHARS && lines.length > 0) break;
            lines.push(bLine);
            chars += bLine.length + 1;
            handledRawSrc[bSrc] = true;
        }
    }

    if (lockedTargets.length > 0) {
        var maxLocked = Math.min(60, lockedTargets.length);
        var chunkSize = 20;
        for (var lStart = 0; lStart < maxLocked; lStart += chunkSize) {
            var slice = lockedTargets.slice(lStart, Math.min(maxLocked, lStart + chunkSize));
            var lockLine = (lStart === 0
                ? "- GIỮ NGUYÊN TÊN & THUẬT NGỮ CHUẨN ĐÃ CÓ TRONG BẢN QT (tuyệt đối không đổi chữ hay đổi dấu): "
                : "- GIỮ NGUYÊN (tiếp): ") + slice.join(", ");
            if (lStart === 0 || chars + lockLine.length <= MAX_MEMORY_PROMPT_CHARS + 900 || lines.length === 0) {
                lines.push(lockLine);
                chars += lockLine.length + 1;
            }
        }
    }

    if (lines.length === 0) return "";
    return "BỘ NHỚ DỊCH BẮT BUỘC CỦA TRUYỆN (ưu tiên cao hơn story_state, đoạn cuối chương trước và bản QT thô):\n" + lines.join("\n");
}

function loadTranslationMemory(text, from, to, source) {
    var context = {
        enabled: false,
        bookId: "",
        prompt: "",
        compactPrompt: "",
        rawFallbackPrompt: "",
        existing: {},
        included: {},
        bookLocked: {},
        qtBookTargets: [],
        qtBookEntries: [],
        lines: [],
        entries: [],
        compactPairs: [],
        promptChars: 0,
        totalRows: 0
    };

    if (!readBoolean("use_translation_memory", true)) return context;

    if (source !== "chapterContent" || !translationSourceDiffers(text, from, to)) return context;
    context.chinese = isChineseSource(text, from);
    context.to = to;

    var info;
    try {
        info = localBook.getInfo();
    } catch (e) {
        return context;
    }

    if (!info || !info.id) return context;

    context.enabled = true;
    context.bookId = String(info.id);
    translationRememberLanguages(context.bookId, from, to);

    var bookNames = {};
    var qtNames = {};
    var qtVp = {};
    var syncLogMap = {};
    var qtPolishOn = readBoolean("qt_polish_mode", false);
    if (context.chinese && to === "vi") {
        try { bookNames = copyPlainMap(localBook.getNames()); } catch (eBn) {}
        try { qtNames = copyPlainMap(localBook.getQtNames()); } catch (eQn) {}
        try { qtVp = copyPlainMap(localBook.getQtVietPhrases()); } catch (eQv) {}
        if (typeof llmQtLoadSyncLog === "function") {
            var sLog = llmQtLoadSyncLog(context.bookId);
            for (var si = 0; si < sLog.length; si++) {
                var sEntry = String(sLog[si] || "");
                var eqPos = sEntry.indexOf("=");
                if (eqPos > 0) {
                    syncLogMap[sEntry.substring(0, eqPos).trim()] = sEntry.substring(eqPos + 1).trim();
                }
            }
        }
        // Ưu tiên 1: Names thủ công trong vBook (localBook.getNames)
        for (var bnKey in bookNames) {
            if (!Object.prototype.hasOwnProperty.call(bookNames, bnKey)) continue;
            var bnSrc = String(bnKey || "").trim();
            var bnTgt = String(bookNames[bnKey] || "").trim();
            if (!bnSrc || !bnTgt) continue;
            context.bookLocked[bnSrc] = bnTgt;
            context.existing[bnSrc] = true;
            if (text.indexOf(bnSrc) >= 0) {
                addMemoryLine(context, bnSrc, bnTgt, "name", "", bnSrc);
            }
        }
    }

    try {
        var totalRows = localDatabase.count(context.bookId, TRANSLATION_MEMORY_TABLE);
        context.totalRows = totalRows;
        var rows;
        if (totalRows > MAX_MEMORY_ROWS) {
            var half = Math.floor(MAX_MEMORY_ROWS / 2);
            rows = localDatabase.list(context.bookId, TRANSLATION_MEMORY_TABLE, 0, half);
            var recentRows = localDatabase.list(
                context.bookId,
                TRANSLATION_MEMORY_TABLE,
                Math.max(0, totalRows - half),
                half
            );
            var mergedRows = [];
            for (var r1 = 0; rows && r1 < rows.length; r1++) mergedRows.push(rows[r1]);
            for (var r2 = 0; recentRows && r2 < recentRows.length; r2++) mergedRows.push(recentRows[r2]);
            rows = mergedRows;
        } else {
            rows = localDatabase.list(context.bookId, TRANSLATION_MEMORY_TABLE, 0, MAX_MEMORY_ROWS);
        }

        var healDbRecords = [];
        var memCandidates = [];
        for (var i = 0; rows && i < rows.length; i++) {
            var rowKey = String(rows[i].key || "").trim();
            if (!rowKey) continue;
            context.existing[rowKey] = true;
            var rawVal = String(rows[i].value || "");

            if (context.chinese && to === "vi") {
                var memTarget = rawVal;
                var parsedMem = null;
                try {
                    parsedMem = JSON.parse(rawVal);
                    if (parsedMem && parsedMem.target) memTarget = String(parsedMem.target);
                } catch (ePm) {}

                if (bookNames[rowKey]) {
                    var bnVal = String(bookNames[rowKey] || "").trim();
                    if (bnVal && memTarget !== bnVal) {
                        if (parsedMem && typeof parsedMem === "object") {
                            parsedMem.target = bnVal;
                            healDbRecords.push({ key: rowKey, value: JSON.stringify(parsedMem) });
                        } else {
                            healDbRecords.push({ key: rowKey, value: JSON.stringify({ target: bnVal, kind: "name", note: "" }) });
                        }
                        if (qtNames[rowKey] && syncLogMap[rowKey] === qtNames[rowKey] && typeof localBook.addQtName === "function") {
                            try {
                                localBook.addQtName(rowKey, bnVal);
                                qtNames[rowKey] = bnVal;
                                if (typeof llmQtAppendSyncLog === "function") llmQtAppendSyncLog(context.bookId, rowKey, bnVal);
                            } catch (eHq1) {}
                        }
                    }
                    continue;
                }

                var qtDictTgt = qtNames[rowKey] ? String(qtNames[rowKey]).trim() : (qtVp[rowKey] ? String(qtVp[rowKey]).trim() : "");
                if (qtDictTgt && memTarget && qtDictTgt !== memTarget) {
                    if (syncLogMap[rowKey] && syncLogMap[rowKey] === qtDictTgt) {
                        // AI từng ghi bản cũ sang QT, người dùng vừa sửa trong mục 4.7 -> đồng bộ lại sang QT ngay trước khi dịch!
                        if (qtNames[rowKey] && typeof localBook.addQtName === "function") {
                            try {
                                localBook.addQtName(rowKey, memTarget);
                                qtNames[rowKey] = memTarget;
                                if (typeof llmQtAppendSyncLog === "function") llmQtAppendSyncLog(context.bookId, rowKey, memTarget);
                            } catch (eHq2) {}
                        } else if (qtVp[rowKey] && typeof localBook.addQtVietPhrase === "function") {
                            try {
                                localBook.addQtVietPhrase(rowKey, memTarget);
                                qtVp[rowKey] = memTarget;
                                if (typeof llmQtAppendSyncLog === "function") llmQtAppendSyncLog(context.bookId, rowKey, memTarget);
                            } catch (eHq3) {}
                        }
                    } else {
                        // Người dùng tự sửa trong từ điển QT (vd: "Thần thâu") -> QT thắng tuyệt đối và tự chữa lành translation_memory!
                        if (parsedMem && typeof parsedMem === "object") {
                            parsedMem.target = qtDictTgt;
                            rawVal = JSON.stringify(parsedMem);
                        } else {
                            rawVal = JSON.stringify({ target: qtDictTgt, kind: qtNames[rowKey] ? "name" : "term", note: "" });
                        }
                        healDbRecords.push({ key: rowKey, value: rawVal });
                    }
                }
            }

            var candHits = countTermOccurrences(text, rowKey, 30);
            if (candHits === 0 && rawVal.indexOf('"aliases"') < 0) continue;
            var candRank = (rawVal.indexOf('"character"') >= 0 || rawVal.indexOf('"place"') >= 0 || rawVal.indexOf('"organization"') >= 0 || rawVal.indexOf('"name"') >= 0) ? 2 : 1;
            memCandidates.push({ key: rowKey, val: rawVal, hits: candHits, rank: candRank, idx: i });
        }
        memCandidates.sort(function (a, b) {
            if (b.hits !== a.hits) return b.hits - a.hits;
            if (b.rank !== a.rank) return b.rank - a.rank;
            return a.idx - b.idx;
        });
        if (healDbRecords.length > 0) {
            try { localDatabase.upsertAll(context.bookId, TRANSLATION_MEMORY_TABLE, healDbRecords); } catch (eHeal) {}
        }
    } catch (databaseError) {}

    // The book's QT names and VietPhrases are Chinese-to-Vietnamese dictionaries.
    var qtCandidates = [];
    if (context.chinese && to === "vi") {
        var qtDicts = [
            { dict: qtNames, kind: "name", rank: 2 },
            { dict: qtVp, kind: "term", rank: 1 }
        ];
        for (var di = 0; di < qtDicts.length; di++) {
            var dObj = qtDicts[di].dict;
            var dKind = qtDicts[di].kind;
            var dRank = qtDicts[di].rank;
            for (var qKey in dObj) {
                if (!Object.prototype.hasOwnProperty.call(dObj, qKey)) continue;
                var qSrc = String(qKey || "").trim();
                var qTgt = String(dObj[qKey] || "").trim();
                if (!qSrc || !qTgt) continue;
                if (!context.bookLocked[qSrc]) context.bookLocked[qSrc] = qTgt;
                context.existing[qSrc] = true;
                var qHits = countTermOccurrences(text, qSrc, 30);
                if (qHits <= 0) continue;
                qtCandidates.push({ src: qSrc, tgt: qTgt, kind: dKind, rank: dRank, hits: qHits, idx: qtCandidates.length });
            }
        }
        qtCandidates.sort(function (a, b) {
            if (b.hits !== a.hits) return b.hits - a.hits;
            if (b.rank !== a.rank) return b.rank - a.rank;
            return a.idx - b.idx;
        });
    }

    // Ưu tiên tên riêng (rank=2) từ DB và từ điển QT trước các thuật ngữ phụ (rank=1) để tránh bị trôi tên riêng khi nhiều bộ nhớ.
    if (typeof memCandidates !== "undefined" && memCandidates && memCandidates.length > 0) {
        for (var mci2 = 0; mci2 < memCandidates.length; mci2++) {
            if (memCandidates[mci2].rank < 2) continue;
            if (context.lines.length >= MAX_MEMORY_MATCHES || context.promptChars >= MAX_MEMORY_PROMPT_CHARS) break;
            addStoredMemoryLine(context, memCandidates[mci2].key, memCandidates[mci2].val, text);
        }
    }
    if (!qtPolishOn && qtCandidates.length > 0) {
        for (var qn2 = 0; qn2 < qtCandidates.length; qn2++) {
            if (qtCandidates[qn2].rank < 2) continue;
            if (context.lines.length >= MAX_MEMORY_MATCHES || context.promptChars >= MAX_MEMORY_PROMPT_CHARS) break;
            addMemoryLine(context, qtCandidates[qn2].src, qtCandidates[qn2].tgt, qtCandidates[qn2].kind, "", qtCandidates[qn2].src);
        }
    }
    if (typeof memCandidates !== "undefined" && memCandidates && memCandidates.length > 0) {
        for (var mci1 = 0; mci1 < memCandidates.length; mci1++) {
            if (memCandidates[mci1].rank >= 2) continue;
            if (context.lines.length >= MAX_MEMORY_MATCHES || context.promptChars >= MAX_MEMORY_PROMPT_CHARS) break;
            addStoredMemoryLine(context, memCandidates[mci1].key, memCandidates[mci1].val, text);
        }
    }

    if (context.chinese && to === "vi") {
        var qtTargetsSeen = {};
        var rawFallbackLines = [];
        var rawFallbackChars = 0;
        for (var qci = 0; qci < qtCandidates.length; qci++) {
            var qc = qtCandidates[qci];
            if (!containsChinese(qc.tgt)) {
                if (context.qtBookTargets.length < 80 && !qtTargetsSeen[qc.tgt]) {
                    qtTargetsSeen[qc.tgt] = true;
                    context.qtBookTargets.push(qc.tgt);
                }
                if (context.qtBookEntries.length < 80) {
                    context.qtBookEntries.push({ src: qc.src, tgt: oneLine(qc.tgt), kind: qc.kind });
                }
                if (!context.included[qc.src]) {
                    context.compactPairs.push(oneLine(qc.src) + "=" + oneLine(qc.tgt));
                    if (qtPolishOn && rawFallbackLines.length < MAX_MEMORY_MATCHES && rawFallbackChars < MAX_MEMORY_PROMPT_CHARS) {
                        var fbLine = "- " + oneLine(qc.src) + " => " + oneLine(qc.tgt) + " [" + qc.kind + "]";
                        if (fbLine.length <= MAX_MEMORY_LINE_CHARS) {
                            rawFallbackLines.push(fbLine);
                            rawFallbackChars += fbLine.length + 1;
                        }
                    }
                }
            }
            if (!qtPolishOn) {
                addMemoryLine(context, qc.src, qc.tgt, qc.kind, "", qc.src);
            }
        }
        if (qtPolishOn && rawFallbackLines.length > 0) {
            var combinedRaw = context.lines.concat(rawFallbackLines);
            context.rawFallbackPrompt = "Dùng chính xác bộ nhớ dịch riêng của truyện dưới đây; không đổi tên hoặc diễn giải lại các mục đã có:\n" +
                combinedRaw.join("\n");
        }
    }

    if (context.lines.length > 0) {
        context.prompt = "Dùng chính xác bộ nhớ dịch riêng của truyện dưới đây; không đổi tên hoặc diễn giải lại các mục đã có:\n" +
            context.lines.join("\n");
    }
    if (context.compactPairs.length > 0) {
        context.compactPrompt = "BỘ NHỚ HIỆN CÓ (source=target):\n" + context.compactPairs.join("\n");
    }

    return context;
}

function addStoredMemoryLine(context, source, rawValue, text) {
    var rawHasAliases = rawValue.indexOf('"aliases"') >= 0;
    if (!rawHasAliases && !translationTermInText(text, source)) return;

    var target = rawValue;
    var kind = "term";
    var note = "";
    var aliases = [];
    var details = [];

    try {
        var data = JSON.parse(rawValue);
        if (data && data.target) target = String(data.target);
        if (data && data.kind) kind = String(data.kind);
        if (data && data.note) note = String(data.note);
        if (data && Array.isArray(data.aliases)) aliases = data.aliases;
        if (data && data.gender && data.gender !== "unknown") details.push("giới tính: " + oneLine(data.gender));
        if (data && data.role) {
            var roleStr = oneLine(data.role);
            if (roleStr.length > 60) roleStr = roleStr.substring(0, 60);
            details.push("vai trò: " + roleStr);
        }
        if (data && Array.isArray(data.relationships)) {
            var relCount = Math.min(2, data.relationships.length);
            for (var relationshipIndex = 0; relationshipIndex < relCount; relationshipIndex++) {
                var relationship = data.relationships[relationshipIndex];
                if (!relationship || !relationship["with"] || !relationship.type) continue;
                var relationshipText = oneLine(relationship["with"]) + ": " + oneLine(relationship.type);
                var addrTo = oneLine(relationship.addressTo || "");
                var addrFrom = oneLine(relationship.addressFrom || "");
                if (addrTo && !(context.chinese && context.to === "vi" && BAN_PRONOUN_RE.test(addrTo))) {
                    relationshipText += ", gọi họ: " + addrTo;
                }
                if (addrFrom && !(context.chinese && context.to === "vi" && BAN_PRONOUN_RE.test(addrFrom))) {
                    relationshipText += ", họ gọi lại: " + addrFrom;
                }
                details.push("quan hệ " + relationshipText);
            }
        }
        if (data && data.autoNote) {
            var autoNoteStr = oneLine(data.autoNote);
            if (autoNoteStr.length > 60) autoNoteStr = autoNoteStr.substring(0, 60);
            details.push(autoNoteStr);
        }
    } catch (e) {}

    var matched = translationTermInText(text, source);
    var validAliases = [];
    for (var aliasIndex = 0; aliasIndex < aliases.length; aliasIndex++) {
        var alias = oneLine(aliases[aliasIndex]);
        if (!alias || alias === source) continue;
        validAliases.push(alias);
        if (translationTermInText(text, alias)) matched = true;
    }
    if (!matched) return;

    if (note) details.unshift(note);
    var displaySource = source;
    if (validAliases.length > 0) displaySource += " (còn gọi: " + validAliases.slice(0, 3).join(", ") + ")";
    addMemoryLine(context, displaySource, target, kind, details.join("; "), source);
    context.included[source] = true;
}

function addMemoryLine(context, source, target, kind, note, rawSource) {
    if (!source || !target || context.included[source]) return;
    // A Chinese "translation" tells the model to keep the source text and snowballs into
    // fully untranslated chapters; ignore such entries, including ones already stored.
    if (containsChinese(target) && !translationWritesHan(context.to)) return;
    if (context.lines.length >= MAX_MEMORY_MATCHES || context.promptChars >= MAX_MEMORY_PROMPT_CHARS) return;

    context.included[source] = true;
    var cleanTarget = oneLine(target);
    var line = "- " + oneLine(source) + " => " + cleanTarget + " [" + oneLine(kind || "term") + "]";
    if (note) line += " — " + oneLine(note);
    if (line.length > MAX_MEMORY_LINE_CHARS) {
        line = line.substring(0, MAX_MEMORY_LINE_CHARS - 3) + "...";
    }
    if (context.promptChars + line.length > MAX_MEMORY_PROMPT_CHARS && context.lines.length > 0) return;
    context.lines.push(line);
    context.promptChars += line.length + 1;
    if (context.entries) {
        context.entries.push({
            rawSource: rawSource || source,
            displaySource: source,
            target: cleanTarget,
            kind: oneLine(kind || "term"),
            note: note ? oneLine(note) : ""
        });
    }
    if (context.compactPairs) {
        context.compactPairs.push(oneLine(rawSource || source) + "=" + cleanTarget);
    }
}

function parseTranslationResult(value, expectsMemory) {
    var raw = (expectsMemory ? stripCodeFence(value) : stripOuterCodeFence(value)).trim();
    if (!expectsMemory && !looksLikeJsonResult(raw)) {
        return { translation: raw, memory: [] };
    }
    var data = parseTranslationJson(raw);
    var translation = readTranslationValue(data);

    if (translation) {
        return {
            translation: translation,
            memory: expectsMemory && Array.isArray(data.memory) ? data.memory : []
        };
    }

    var extracted = extractLooseTranslation(raw);
    if (extracted) return { translation: extracted, memory: [] };

    if (!expectsMemory && !looksLikeJsonResult(raw)) {
        return { translation: raw, memory: [] };
    }

    return { translation: "", memory: [] };
}

function parseTranslationJson(value) {
    try {
        return JSON.parse(value);
    } catch (e) {}

    var start = value.indexOf("{");
    var end = value.lastIndexOf("}");
    if (start < 0 || end <= start) return null;

    try {
        return JSON.parse(value.substring(start, end + 1));
    } catch (e2) {
        return null;
    }
}

function readTranslationValue(data) {
    if (!data || data.translation === null || data.translation === undefined) return "";
    if (typeof data.translation === "string") return data.translation;
    if (data.translation && typeof data.translation.text === "string") return data.translation.text;
    return "";
}

function extractLooseTranslation(value) {
    var memoryDelimited = value.match(/"translation"\s*:\s*"([\s\S]*)"\s*,\s*"memory"\s*:/);
    if (memoryDelimited) return decodeLooseJsonString(memoryDelimited[1]);

    var match = value.match(/"translation"\s*:\s*"((?:\\.|[^"\\])*)"/);
    return match ? decodeLooseJsonString(match[1]) : "";
}

function decodeLooseJsonString(value) {
    try {
        return String(JSON.parse('"' + value + '"'));
    } catch (e) {}

    try {
        var escapedControls = value
            .replace(/\r/g, "\\r")
            .replace(/\n/g, "\\n")
            .replace(/\t/g, "\\t");
        return String(JSON.parse('"' + escapedControls + '"'));
    } catch (e2) {}

    return String(value)
        .replace(/\\r\\n/g, "\n")
        .replace(/\\n/g, "\n")
        .replace(/\\r/g, "\n")
        .replace(/\\t/g, "\t")
        .replace(/\\"/g, '"')
        .replace(/\\\\/g, "\\")
        .trim();
}

function looksLikeJsonResult(value) {
    var trimmed = String(value || "").trim();
    if (/"translation"\s*:/.test(trimmed)) return true;
    // Chỉ coi là JSON nếu có cấu trúc JSON thực sự ({"key": ...}), KHÔNG chặn thoại {độc thoại} hay [Thông báo hệ thống]
    if (/^\{\s*"[^"\r\n]+"\s*:/.test(trimmed)) return true;
    if (/^\[\s*\{\s*"[^"\r\n]+"\s*:/.test(trimmed)) return true;
    return false;
}

function sanitizeTranslationOutput(text, original, to) {
    var out = String(text || "")
        .replace(/\r\n?/g, "\n")
        .replace(/[\u200B-\u200D\uFEFF]/g, "")
        .replace(/[\u00A0\u3000]/g, " ")
        .replace(/<(think|thought|reasoning)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "")
        .replace(/^\s*<(?:think|thought|reasoning)\b[^>]*>[\s\S]*$/i, "")
        .replace(/<raw_chinese\b[^>]*>[\s\S]*?<\/raw_chinese\s*>/gi, "")
        .replace(/<raw_chinese\b[^>]*>[\s\S]*?(?=<qt_draft\b)/gi, "")
        .replace(/<raw_chinese\b[^>]*>[^\r\n]*/gi, "")
        .replace(/<(story_state|previous_tail|glossary|source_task|pronoun_rules|hard_pronoun_lock|prose_examples|relationships)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "")
        .replace(/<\/?(?:think|thought|reasoning|story_state|previous_tail|glossary|source_task|pronoun_rules|hard_pronoun_lock|prose_examples|relationships|raw_chinese)\b[^>]*>/gi, "")
        .trim();
    if (!out) return "";
    // Bóc vỏ thẻ bọc ngoài (kể cả <qt_draft> nếu model bọc bản biên tập bên trong thay vì xóa mất nội dung)
    out = out.replace(/^\s*<(?:output|translation|result|response|qt_draft)[^>]*>\s*/i, "");
    out = out.replace(/\s*<\/(?:output|translation|result|response|qt_draft)>\s*$/i, "");
    out = out.replace(/<\/?qt_draft[^>]*>/gi, "");
    if (out.indexOf("*") >= 0) {
        // Xử lý ***in đậm + nghiêng*** -> bỏ dấu sao cho sạch TTS
        out = out.replace(/\*\*\*([^\r\n*]+?)\*\*\*/g, "$1");
        // Bỏ dấu sao kép **...** nhưng giữ nguyên ký hiệu che từ ** rời rạc trong thoại
        out = out.replace(/\*\*(\S(?:(?!\*\*)[^\r\n])*?\S|\S)\*\*/g, "$1");
        // Bỏ *in nghiêng* đơn nếu nguyên tác không dùng dấu * (tránh làm hỏng che từ s*x hoặc **)
        if (String(original || "").indexOf("*") < 0) {
            out = out.replace(/(^|[\s“"‘'(\[\u3010,;:.!?—\-])\*([^\s*](?:[^\r\n*]*?[^\s*])?)\*(?=$|[\s”"’')\]\u3011.,;:!?—\-])/g, "$1$2");
        }
    }
    // Bỏ tiêu đề Markdown (# ) ở đầu dòng nếu nguyên tác không dùng #
    if (String(original || "").indexOf("# ") < 0) {
        out = out.replace(/(^|\n)#{1,6}[ \t]+/g, "$1");
    }
    if (!/(^|\n)[ \t]*[-*_]{3,}[ \t]*($|\n)/.test(String(original || ""))) {
        out = out.replace(/(^|\n)[ \t]*([-*_])\2{2,}[ \t]*(?=\n|$)/g, "$1");
    }
    if (String(original || "").indexOf("```") < 0 && out.indexOf("```") >= 0) {
        out = out.replace(/(^|\n)[ \t]*```[^\r\n]*(?=\n|$)/g, "$1");
    }

    // Chuẩn hóa dấu câu CJK full-width và khoảng trắng TTS (an toàn 100%: mask trước HTML & URL)
    var targetCode = String(to || "").toLowerCase();
    var isCjkTarget = targetCode === "zh" || targetCode.indexOf("zh-") === 0 || targetCode === "ja";
    if (!isCjkTarget) {
        var stash = [];
        function protectToken(match) {
            var token = "\uE000" + stash.length + "\uE001";
            stash.push(match);
            return token;
        }
        var lowOut = out.toLowerCase();
        var hasTagsOrUrls = out.indexOf("<") >= 0 || lowOut.indexOf("http") >= 0 || lowOut.indexOf("www.") >= 0 || out.indexOf("@") >= 0 || out.indexOf("&") >= 0;
        if (hasTagsOrUrls) {
            out = out.replace(/<\/?[a-zA-Z][^>\r\n]*>/g, protectToken);
            out = out.replace(/https?:\/\/[^\s<>"'\)\]\u201D]+/gi, protectToken);
            out = out.replace(/\bwww\.[^\s<>"'\)\]\u201D]+/gi, protectToken);
            out = out.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, protectToken);
            out = out.replace(/&(?:#[0-9]+|#x[0-9a-fA-F]+|[a-zA-Z]{2,8});/g, protectToken);
        }

        out = out.replace(SAN_RE_CJK_PERIOD, ". $1");
        // Dọn dòng phân cảnh trang trí (———, ===, ~~~, ···, ◆◇◆, * * *, ◇ ◇ ◇) đứng trơ trọi; giữ nguyên dòng ...... im lặng
        out = out.replace(/(^|\n)[ \t]*(?:[\u2014\u2500=~\u00B7\u2022\u25C6\u25C7\u2605\u2606\u203B\uFF0A][ \t]*){3,}(?=\n|$)/g, "$1");
        if (String(original || "").indexOf("*") < 0) {
            out = out.replace(/(^|\n)[ \t]*(?:\*[ \t]+){2,}\*[ \t]*(?=\n|$)/g, "$1");
        }
        // Hạ chữ số, chữ cái Latin và toán tử Full-Width (０-９, Ａ-Ｚ, ａ-ｚ, ％, ＋, ＝, ／) về ASCII chuẩn TTS
        out = out.replace(/[\uFF10-\uFF19\uFF21-\uFF3A\uFF41-\uFF5A\uFF05\uFF0B\uFF1D\uFF0F]/g, function (ch) {
            return String.fromCharCode(ch.charCodeAt(0) - 0xFEE0);
        });
        out = out.replace(/[\uFF5E\u301C]+/g, "~");
        // Ngoặc 「...」/『...』 lồng bên trong “...” đổi thành '...' để không lồng ngoặc kép
        out = out.replace(/\u201C([^\u201D\r\n]*)\u201D/g, function (full, inner) {
            if (!/[\u300C\u300E\u300D\u300F]/.test(inner)) return full;
            return "\u201C" + inner.replace(/[\u300C\u300E]/g, "'").replace(/[\u300D\u300F]/g, "'") + "\u201D";
        });
        out = out
            .replace(/\u2026{2,}|\u2026/g, "...")
            .replace(/\.{4,}/g, "...")
            .replace(/(^|[^.])\.\.(?!\.)/g, "$1...")
            .replace(/\u2014{2,}|\u2500{2,}/g, " \u2014 ")
            .replace(/\uFF0C/g, ",")
            .replace(/\u3002/g, ".")
            .replace(/\uFF1A/g, ":")
            .replace(/\uFF1B/g, ";")
            .replace(/\uFF01/g, "!")
            .replace(/\uFF1F/g, "?")
            .replace(/\u3001/g, ",")
            .replace(/\uFF08/g, "(")
            .replace(/\uFF09/g, ")")
            .replace(/[\u300C\u300E]/g, "\u201C")
            .replace(/[\u300D\u300F]/g, "\u201D")
            .replace(/\u300A/g, "'")
            .replace(/\u300B/g, "'");

        // Vá cặp khung hệ thống bị lệch 【...] hoặc [...】
        out = out.replace(/\u3010([^\r\n\u3010\u3011\[\]]+)\]/g, "\u3010$1\u3011");
        out = out.replace(/\[([^\r\n\u3010\u3011\[\]]+)\u3011/g, "[$1]");

        // Khoảng trắng chuẩn cho TTS (giữ nguyên số 3.14, 1,000, 12:30, HP:100)
        out = out.replace(SAN_RE_EM_DASH, "$1 \u2014 $2");
        out = out.replace(/[ \t]*\u2014[ \t]*([\u201D\)\]\u3011\n]|$)/g, " \u2014$1");
        out = out.replace(/[ \t]+([,.;:!?\)\]\u201D\u3011])/g, "$1");
        out = out.replace(/([\(\[\u201C\u3010])[ \t]+/g, "$1");
        out = out.replace(SAN_RE_PUNCT_SPACE, "$1 $2");
        out = out.replace(/([!?])([0-9])/g, "$1 $2");
        out = out.replace(SAN_RE_SENTENCE_DOT, "$1. $2");
        out = out.replace(SAN_RE_DIGIT_SENTENCE_DOT, "$1. $2");
        out = out.replace(SAN_RE_ELLIPSIS_JOIN, "$1... $2");
        out = out.replace(SAN_RE_OPEN_QUOTE, "$1 $2");
        out = out.replace(SAN_RE_CLOSE_QUOTE, "$1 $2");
        out = out.replace(/([\u201D\u3011])([\u201C\u30100-9])/g, "$1 $2");
        if (targetCode === "vi") {
            out = out.replace(/^Thứ\s+([0-9]{1,5})\s+chương(?:\s*[:：\-—]\s*|\s+)/i, "Chương $1: ");
        }
        out = out.replace(/[ \t]{2,}/g, " ");
        out = out.replace(/[ \t]+\n/g, "\n").replace(/\n[ \t]+/g, "\n");
        out = out.replace(/\n{3,}/g, "\n\n");
        out = dedupConsecutiveRepetitions(out, original);

        out = out.replace(/\uE000(\d+)\uE001/g, function (_, idx) {
            return stash[parseInt(idx, 10)] || "";
        });
    }
    return out.trim();
}

var DEDUP_NON_WORD_RE = new RegExp("[^0-9" + SAN_LATIN_CHARS + "]+", "g");
var DEDUP_LOWER_START_RE = new RegExp("^[" + SAN_LOWER_CHARS + "]");
var DEDUP_UPPER_START_RE = new RegExp("^[" + SAN_UPPER_CHARS + "]");
var DEDUP_CONTRAST_WORDS = {
    "trái": 1, "phải": 1, "trên": 1, "dưới": 1, "trước": 1, "sau": 1, "trong": 1, "ngoài": 1,
    "đông": 1, "tây": 1, "nam": 1, "bắc": 1, "sáng": 1, "tối": 1, "ngày": 1, "đêm": 1,
    "đầu": 1, "cuối": 1, "lên": 1, "xuống": 1, "vào": 1, "ra": 1,
    "một": 1, "hai": 1, "ba": 1, "bốn": 1, "năm": 1, "sáu": 1, "bảy": 1, "tám": 1, "chín": 1, "mười": 1,
    "nhất": 1, "nhì": 1, "tư": 1, "thứ": 1,
    "ta": 1, "ngươi": 1, "ngài": 1, "hắn": 1, "nàng": 1, "cô": 1, "y": 1, "gã": 1, "lão": 1, "họ": 1
};
var DEDUP_NEG_WORDS = {
    "không": 1, "chưa": 1, "chẳng": 1, "đừng": 1, "chớ": 1, "phi": 1, "vô": 1
};

function dedupNormalizeKey(str) {
    return String(str || "")
        .toLowerCase()
        .replace(DEDUP_NON_WORD_RE, " ")
        .replace(/\s+/g, " ")
        .trim();
}

function dedupSplitSentences(line) {
    var s = String(line || "");
    var len = s.length;
    var segs = [];
    var start = 0;
    var i = 0;
    while (i < len) {
        var ch = s.charAt(i);
        if (ch === "." || ch === "!" || ch === "?" || ch === "\u2026") {
            var pStart = i;
            var pEnd = i + 1;
            while (pEnd < len) {
                var nc = s.charAt(pEnd);
                if (nc === "." || nc === "!" || nc === "?" || nc === "\u2026") {
                    pEnd++;
                } else {
                    break;
                }
            }
            var dotCount = pEnd - pStart;
            if (ch === "." && dotCount === 1 && pStart > 0 && pEnd < len) {
                var prevC = s.charAt(pStart - 1);
                var nextC = s.charAt(pEnd);
                if (prevC >= "0" && prevC <= "9" && nextC >= "0" && nextC <= "9") {
                    i = pEnd;
                    continue;
                }
            }
            var cEnd = pEnd;
            while (cEnd < len) {
                var cc = s.charAt(cEnd);
                if (cc === "\u201D" || cc === '"' || cc === "'" || cc === "\u2019" || cc === ")" || cc === "]" || cc === "\u3011") {
                    cEnd++;
                } else {
                    break;
                }
            }
            var wsStart = cEnd;
            var wsEnd = cEnd;
            while (wsEnd < len) {
                var wc = s.charAt(wsEnd);
                if (wc === " " || wc === "\t") {
                    wsEnd++;
                } else {
                    break;
                }
            }
            var atEnd = wsEnd >= len;
            var hasWs = wsEnd > wsStart;
            if (atEnd || hasWs) {
                var isEllipsis = (ch === "\u2026") || (ch === "." && dotCount >= 2);
                if (isEllipsis && !atEnd) {
                    var afterChar = s.charAt(wsEnd);
                    if (DEDUP_LOWER_START_RE.test(afterChar)) {
                        i = wsEnd;
                        continue;
                    }
                }
                var piece = s.substring(start, cEnd).trim();
                if (piece) segs.push(piece);
                start = wsEnd;
                i = wsEnd;
                continue;
            }
            i = pEnd;
            continue;
        }
        i++;
    }
    if (start < len) {
        var tail = s.substring(start).trim();
        if (tail) segs.push(tail);
    }
    return segs;
}

function dedupIsProtectedShort(seg, norm, words) {
    if (!norm) return true;
    if (words.length < 3 || norm.length < 12) return true;
    if (words.length <= 3 && norm.length < 15) return true;
    if (/[!?]/.test(String(seg || "")) && words.length < 5 && norm.length < 24) return true;
    return false;
}

function dedupExtractSignature(seg, words) {
    var nums = String(seg || "").match(/\d+/g) || [];
    var negCount = 0;
    for (var wi = 0; wi < words.length; wi++) {
        if (DEDUP_NEG_WORDS[words[wi]]) negCount++;
    }
    var rawTokens = String(seg || "").trim().split(/\s+/);
    var caps = [];
    for (var ti = 1; ti < rawTokens.length; ti++) {
        var tk = rawTokens[ti];
        if (!tk) continue;
        var prevTk = rawTokens[ti - 1];
        if (/^[\u201C"'\(\[\u3010]/.test(tk) || /[.!?\u2026\u201C"'\(\[\u3010]$/.test(prevTk)) continue;
        var cleanTk = tk.replace(/^[^0-9A-Za-z\u00C0-\u024F\u1E00-\u1EFF]+|[^0-9A-Za-z\u00C0-\u024F\u1E00-\u1EFF]+$/g, "");
        if (cleanTk.length >= 2 && DEDUP_UPPER_START_RE.test(cleanTk)) {
            caps.push(cleanTk.toLowerCase());
        }
    }
    return {
        nums: nums.join(","),
        negCount: negCount,
        caps: caps.join(",")
    };
}

function dedupAreSimilarSentences(segA, segB, allowNearDup) {
    var normA = dedupNormalizeKey(segA);
    var normB = dedupNormalizeKey(segB);
    if (!normA || !normB) return false;
    var wordsA = normA.split(" ");
    var wordsB = normB.split(" ");
    if (normA === normB) {
        return !dedupIsProtectedShort(segA, normA, wordsA);
    }
    if (!allowNearDup) return false;
    if (wordsA.length < 6 || wordsB.length < 6 || normA.length < 26 || normB.length < 26) return false;
    var minLen = Math.min(wordsA.length, wordsB.length);
    var maxLen = Math.max(wordsA.length, wordsB.length);
    if ((minLen / maxLen) < 0.72) return false;

    var sigA = dedupExtractSignature(segA, wordsA);
    var sigB = dedupExtractSignature(segB, wordsB);
    if (sigA.nums !== sigB.nums || sigA.negCount !== sigB.negCount || sigA.caps !== sigB.caps) {
        return false;
    }

    var mapA = {};
    var mapB = {};
    var i;
    for (i = 0; i < wordsA.length; i++) mapA[wordsA[i]] = (mapA[wordsA[i]] || 0) + 1;
    for (i = 0; i < wordsB.length; i++) mapB[wordsB[i]] = (mapB[wordsB[i]] || 0) + 1;

    var inter = 0;
    var w;
    for (w in mapA) {
        if (!Object.prototype.hasOwnProperty.call(mapA, w)) continue;
        if (mapB[w]) {
            inter += Math.min(mapA[w], mapB[w]);
        } else if (DEDUP_CONTRAST_WORDS[w]) {
            return false;
        }
    }
    for (w in mapB) {
        if (!Object.prototype.hasOwnProperty.call(mapB, w)) continue;
        if (!mapA[w] && DEDUP_CONTRAST_WORDS[w]) {
            return false;
        }
    }

    var dice = (2 * inter) / (wordsA.length + wordsB.length);
    var containment = inter / minLen;
    if (dice < 0.84 && containment < 0.92) return false;

    var biA = {};
    var biCountA = Math.max(0, wordsA.length - 1);
    var biCountB = Math.max(0, wordsB.length - 1);
    for (i = 0; i < biCountA; i++) {
        biA[wordsA[i] + " " + wordsA[i + 1]] = true;
    }
    var biInter = 0;
    for (i = 0; i < biCountB; i++) {
        if (biA[wordsB[i] + " " + wordsB[i + 1]]) biInter++;
    }
    var biOverlap = biInter / Math.max(1, Math.min(biCountA, biCountB));
    return (dice >= 0.84 && biOverlap >= 0.58) || (containment >= 0.92 && biOverlap >= 0.70);
}

function dedupPickBetter(segA, segB) {
    var hanA = countChinese(segA);
    var hanB = countChinese(segB);
    if (hanA !== hanB) return hanA < hanB ? segA : segB;
    var qOpenA = (String(segA || "").match(/\u201C/g) || []).length;
    var qCloseA = (String(segA || "").match(/\u201D/g) || []).length;
    var qOpenB = (String(segB || "").match(/\u201C/g) || []).length;
    var qCloseB = (String(segB || "").match(/\u201D/g) || []).length;
    var balA = (qOpenA === qCloseA) ? 1 : 0;
    var balB = (qOpenB === qCloseB) ? 1 : 0;
    if (balA !== balB) return balA > balB ? segA : segB;
    if (String(segB || "").length > String(segA || "").length) return segB;
    return segA;
}

function dedupIntraSentenceClauses(line) {
    var s = String(line || "");
    if (s.length < 36 || (s.indexOf(",") < 0 && s.indexOf(";") < 0)) return s;
    var parts = s.split(/([,;]\s+)/);
    if (parts.length < 3) return s;
    var out = [parts[0]];
    var prevNorm = dedupNormalizeKey(parts[0]);
    for (var i = 1; i + 1 < parts.length; i += 2) {
        var sep = parts[i];
        var clause = parts[i + 1];
        var curNorm = dedupNormalizeKey(clause);
        var curWords = curNorm ? curNorm.split(" ") : [];
        if (curNorm && curNorm.length >= 16 && curWords.length >= 4 && curNorm === prevNorm) {
            continue;
        }
        out.push(sep + clause);
        prevNorm = curNorm;
    }
    return out.join("");
}

function dedupConsecutiveRepetitions(text, original) {
    var src = String(text || "");
    if (src.length < 26) return src;

    var origHasDupLine = false;
    var origHasDupSent = false;
    var origHasWindowDupSent = false;
    if (original) {
        var origStr = String(original).replace(/\r\n?/g, "\n");
        var oLines = origStr.split("\n");
        var prevOrig = "";
        for (var oi = 0; oi < oLines.length; oi++) {
            var curOrig = oLines[oi].trim();
            if (!curOrig) continue;
            if (curOrig.length >= 6 && curOrig === prevOrig) {
                origHasDupLine = true;
                break;
            }
            prevOrig = curOrig;
        }
        var oSents = origStr.split(/[。！？\n]+/);
        var prevOSent = "";
        var origRecent = [];
        for (var osi = 0; osi < oSents.length; osi++) {
            var curOSent = oSents[osi].trim();
            if (!curOSent) continue;
            if (curOSent.length >= 6 && curOSent === prevOSent) {
                origHasDupSent = true;
            }
            if (curOSent.length >= 10) {
                if (origRecent.indexOf(curOSent) >= 0) {
                    origHasWindowDupSent = true;
                }
                origRecent.push(curOSent);
                if (origRecent.length > 4) origRecent.shift();
            }
            prevOSent = curOSent;
        }
    }
    var allowSentenceDedup = !origHasDupSent;
    var allowWindowDedup = !origHasDupSent && !origHasWindowDupSent;
    var recentSents = [];

    function isWindowDuplicate(seg) {
        if (!allowWindowDedup) return false;
        var segNorm = dedupNormalizeKey(seg);
        if (!segNorm || segNorm.length < 24) return false;
        var segWords = segNorm.split(" ").length;
        if (segWords < 5) return false;
        for (var w = 0; w < recentSents.length; w++) {
            var prev = recentSents[w];
            if (prev.norm === segNorm) return true;
            if (segNorm.length >= 36 && segWords >= 8 && prev.norm.length >= 36 && prev.words >= 8 &&
                dedupAreSimilarSentences(prev.raw, seg, true)) {
                return true;
            }
        }
        return false;
    }

    function pushRecentSent(seg) {
        var n = dedupNormalizeKey(seg);
        if (!n || n.length < 24) return;
        var wCount = n.split(" ").length;
        if (wCount < 5) return;
        recentSents.push({ raw: seg, norm: n, words: wCount });
        if (recentSents.length > 3) recentSents.shift();
    }

    var lines = src.split("\n");
    var outLines = [];
    var lastNonEmptyIdx = -1;

    for (var i = 0; i < lines.length; i++) {
        var line = lines[i];
        var trimmed = line.trim();
        if (!trimmed) {
            outLines.push(line);
            continue;
        }

        if (allowSentenceDedup) {
            var clauseClean = dedupIntraSentenceClauses(trimmed);
            if (clauseClean !== trimmed) {
                trimmed = clauseClean.trim();
                line = trimmed;
            }

            var segs = dedupSplitSentences(trimmed);
            if (segs.length >= 2) {
                var keptSegs = [];
                var s = 0;
                while (s < segs.length) {
                    if (s + 3 < segs.length) {
                        var n0 = dedupNormalizeKey(segs[s]);
                        var n1 = dedupNormalizeKey(segs[s + 1]);
                        var n2 = dedupNormalizeKey(segs[s + 2]);
                        var n3 = dedupNormalizeKey(segs[s + 3]);
                        var pairWords = (n0 + " " + n1).trim().split(" ");
                        if (n0 && n1 && n0 === n2 && n1 === n3 && (n0.length + n1.length) >= 18 && pairWords.length >= 4) {
                            keptSegs.push(dedupPickBetter(segs[s], segs[s + 2]));
                            keptSegs.push(dedupPickBetter(segs[s + 1], segs[s + 3]));
                            s += 4;
                            continue;
                        }
                    }
                    if (keptSegs.length > 0 && dedupAreSimilarSentences(keptSegs[keptSegs.length - 1], segs[s], true)) {
                        keptSegs[keptSegs.length - 1] = dedupPickBetter(keptSegs[keptSegs.length - 1], segs[s]);
                        s++;
                        continue;
                    }
                    keptSegs.push(segs[s]);
                    s++;
                }
                if (keptSegs.length < segs.length) {
                    trimmed = keptSegs.join(" ").trim();
                    line = trimmed;
                }
            }
        }

        if (!origHasDupLine && lastNonEmptyIdx >= 0) {
            var prevTrimmed = outLines[lastNonEmptyIdx].trim();
            if (dedupAreSimilarSentences(prevTrimmed, trimmed, true)) {
                outLines[lastNonEmptyIdx] = dedupPickBetter(prevTrimmed, trimmed);
                continue;
            }
            if (allowSentenceDedup) {
                var prevSegs = dedupSplitSentences(prevTrimmed);
                var curSegs = dedupSplitSentences(trimmed);
                if (prevSegs.length > 0 && curSegs.length > 0) {
                    var prevLast = prevSegs[prevSegs.length - 1];
                    var curFirst = curSegs[0];
                    if (dedupAreSimilarSentences(prevLast, curFirst, true)) {
                        var bestCross = dedupPickBetter(prevLast, curFirst);
                        if (curSegs.length === 1) {
                            prevSegs[prevSegs.length - 1] = bestCross;
                            outLines[lastNonEmptyIdx] = prevSegs.join(" ");
                            continue;
                        } else if (prevSegs.length === 1) {
                            curSegs[0] = bestCross;
                            outLines[lastNonEmptyIdx] = "";
                            trimmed = curSegs.join(" ").trim();
                            line = trimmed;
                        } else {
                            prevSegs[prevSegs.length - 1] = bestCross;
                            outLines[lastNonEmptyIdx] = prevSegs.join(" ");
                            curSegs.shift();
                            trimmed = curSegs.join(" ").trim();
                            line = trimmed;
                        }
                    }
                }
            }
        }

        if (allowWindowDedup) {
            var winSegs = dedupSplitSentences(trimmed);
            if (winSegs.length > 0) {
                var keptWin = [];
                var inLineRecent = [];
                for (var ws = 0; ws < winSegs.length; ws++) {
                    var curWs = winSegs[ws];
                    var dupInWindow = isWindowDuplicate(curWs);
                    if (!dupInWindow && inLineRecent.length > 0) {
                        var curWsNorm = dedupNormalizeKey(curWs);
                        var curWsWords = curWsNorm ? curWsNorm.split(" ").length : 0;
                        if (curWsNorm && curWsNorm.length >= 24 && curWsWords >= 5) {
                            for (var il = 0; il < inLineRecent.length; il++) {
                                if (inLineRecent[il].norm === curWsNorm ||
                                    (curWsNorm.length >= 36 && curWsWords >= 8 && inLineRecent[il].norm.length >= 36 && inLineRecent[il].words >= 8 &&
                                     dedupAreSimilarSentences(inLineRecent[il].raw, curWs, true))) {
                                    dupInWindow = true;
                                    break;
                                }
                            }
                        }
                    }
                    if (dupInWindow) continue;
                    keptWin.push(curWs);
                    var kwNorm = dedupNormalizeKey(curWs);
                    if (kwNorm && kwNorm.length >= 24) {
                        var kwWords = kwNorm.split(" ").length;
                        if (kwWords >= 5) inLineRecent.push({ raw: curWs, norm: kwNorm, words: kwWords });
                    }
                }
                if (keptWin.length === 0) continue;
                if (keptWin.length < winSegs.length) {
                    trimmed = keptWin.join(" ").trim();
                    line = trimmed;
                }
            }
        }

        var finalSegsForWindow = dedupSplitSentences(trimmed);
        for (var fw = 0; fw < finalSegsForWindow.length; fw++) {
            pushRecentSent(finalSegsForWindow[fw]);
        }

        lastNonEmptyIdx = outLines.length;
        outLines.push(line);
    }

    return outLines.join("\n").replace(/\n{3,}/g, "\n\n");
}

function stripLeadingContextEcho(text, contextBridge, qtDraft) {
    var src = String(text || "");
    var bridge = String(contextBridge || "").trim();
    if (!src || !bridge) return src;

    var bridgeParts = [];
    var bLines = bridge.replace(/\r\n?/g, "\n").split("\n");
    for (var bi = 0; bi < bLines.length; bi++) {
        var bl = bLines[bi].trim();
        if (!bl) continue;
        bridgeParts.push(bl);
        var bSegs = dedupSplitSentences(bl);
        for (var bsi = 0; bsi < bSegs.length; bsi++) {
            bridgeParts.push(bSegs[bsi]);
        }
    }
    if (bridgeParts.length === 0) return src;

    var qtLeadSegs = [];
    if (qtDraft) {
        var qLines = String(qtDraft).replace(/\r\n?/g, "\n").split("\n");
        for (var qi = 0; qi < qLines.length && qtLeadSegs.length < 3; qi++) {
            var ql = qLines[qi].trim();
            if (!ql) continue;
            qtLeadSegs.push(ql);
            var qSegs = dedupSplitSentences(ql);
            if (qSegs.length > 0) qtLeadSegs.push(qSegs[0]);
        }
    }

    var lines = src.split("\n");
    var stripped = 0;
    var idx = 0;
    while (idx < lines.length && stripped < 2) {
        var cur = lines[idx].trim();
        if (!cur) {
            idx++;
            continue;
        }
        if (/^Chương\s+\d+/i.test(cur)) {
            idx++;
            continue;
        }
        var curNorm = dedupNormalizeKey(cur);
        var curWords = curNorm ? curNorm.split(" ") : [];
        if (curNorm.length < 22 || curWords.length < 5) break;

        var matchedBridge = false;
        for (var pi = 0; pi < bridgeParts.length; pi++) {
            if (dedupAreSimilarSentences(cur, bridgeParts[pi], true)) {
                matchedBridge = true;
                break;
            }
        }
        if (!matchedBridge) break;

        var inQt = false;
        for (var qti = 0; qti < qtLeadSegs.length; qti++) {
            if (dedupAreSimilarSentences(cur, qtLeadSegs[qti], true)) {
                inQt = true;
                break;
            }
        }
        if (inQt) break;

        var hasRemaining = false;
        for (var ri = idx + 1; ri < lines.length; ri++) {
            if (lines[ri].trim()) {
                hasRemaining = true;
                break;
            }
        }
        if (!hasRemaining) break;

        lines[idx] = "";
        stripped++;
        idx++;
    }

    if (stripped === 0) return src;
    return lines.join("\n").replace(/^\n+/, "").replace(/\n{3,}/g, "\n\n").trim();
}

function escapeRegExpLiteral(str) {
    return String(str || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function repairDuplicatedSyllableNames(text, original, qtDraft, bookLocked) {
    var out = String(text || "");
    if (!out || !bookLocked) return out;
    var origStr = String(original || "");
    var qtLower = String(qtDraft || "").toLowerCase();
    var upperStartRe = new RegExp("^[" + SAN_UPPER_CHARS + "]");
    var byFirst = {};
    var allTargetsLower = [];

    for (var k in bookLocked) {
        if (!Object.prototype.hasOwnProperty.call(bookLocked, k)) continue;
        var srcKey = String(k || "").trim();
        var tgtVal = String(bookLocked[k] || "").trim().replace(/\s+/g, " ");
        if (!srcKey || !tgtVal) continue;
        allTargetsLower.push(tgtVal.toLowerCase());
        if (origStr.indexOf(srcKey) < 0) continue;
        var parts = tgtVal.split(" ");
        if (parts.length !== 2) continue;
        var first = parts[0];
        var second = parts[1];
        if (!first || !second || first === second) continue;
        if (first.length < 2 || second.length < 2) continue;
        if (!upperStartRe.test(first) || !upperStartRe.test(second)) continue;
        if (!byFirst[first]) byFirst[first] = [];
        var seenFull = false;
        for (var ci = 0; ci < byFirst[first].length; ci++) {
            if (byFirst[first][ci].full === tgtVal) {
                seenFull = true;
                break;
            }
        }
        if (!seenFull) {
            byFirst[first].push({ src: srcKey, first: first, full: tgtVal });
        }
    }

    for (var fKey in byFirst) {
        if (!Object.prototype.hasOwnProperty.call(byFirst, fKey)) continue;
        var cands = byFirst[fKey];
        if (cands.length !== 1) continue;
        var cand = cands[0];
        var dupName = cand.first + " " + cand.first;
        if (out.indexOf(dupName) < 0) continue;
        var dupLower = dupName.toLowerCase();
        if (qtLower && qtLower.indexOf(dupLower) >= 0) continue;

        var targetConflict = false;
        for (var ti = 0; ti < allTargetsLower.length; ti++) {
            if (allTargetsLower[ti].indexOf(dupLower) >= 0) {
                targetConflict = true;
                break;
            }
        }
        if (targetConflict) continue;

        var firstHan = cand.src.charAt(0);
        if (firstHan && origStr.indexOf(firstHan + firstHan) >= 0) continue;

        var dupRe = new RegExp("(^|[^" + SAN_LATIN_CHARS + "])" + escapeRegExpLiteral(dupName) + "(?=$|[^" + SAN_LATIN_CHARS + "])", "g");
        out = out.replace(dupRe, "$1" + cand.full);
    }
    return out;
}

var VI_DIACRITIC_TEST_RE = /[\u00C0-\u024F\u1E00-\u1EFF]/;
var VI_UPPER_START_RE = new RegExp("^[" + SAN_UPPER_CHARS + "]");
var VI_WORD_SPAN_RE = new RegExp("[" + SAN_LATIN_CHARS + "]+", "g");
var VI_CORRUPT_TOKEN_RE = new RegExp("[" + SAN_LATIN_CHARS + "#@\\$%\\^&\\*_~\\|]+", "g");
var VI_CORRUPT_SYM_TEST_RE = /[#@$%^&*_~|]/;
var VI_CORRUPT_SYM_SPLIT_RE = /[#@$%^&*_~|]+/;
var VI_LETTER_TEST_RE = new RegExp("[" + SAN_LATIN_CHARS + "]");
var VI_VALID_CODA_RE = new RegExp("(?:[aeiouy\\u00C0-\\u024F\\u1E00-\\u1EFF]|ch|ng|nh|[cmnpt])$", "i");

function foldVietnameseDiacritics(str) {
    var s = String(str || "").toLowerCase();
    s = s.replace(/[àáảãạăằắẳẵặâầấẩẫậ]/g, "a");
    s = s.replace(/[èéẻẽẹêềếểễệ]/g, "e");
    s = s.replace(/[ìíỉĩị]/g, "i");
    s = s.replace(/[òóỏõọôồốổỗộơờớởỡợ]/g, "o");
    s = s.replace(/[ùúủũụưừứửữự]/g, "u");
    s = s.replace(/[ỳýỷỹỵ]/g, "y");
    s = s.replace(/đ/g, "d");
    return s;
}

function isProtectedSymbolToken(tok, origStr, origHasStar) {
    if (!tok || !VI_CORRUPT_SYM_TEST_RE.test(tok) || !VI_LETTER_TEST_RE.test(tok)) return true;
    if (origStr && origStr.indexOf(tok) >= 0) return true;
    var first = tok.charAt(0);
    if (first === "#" || first === "@" || first === "$" || first === "_" || first === "*" || first === "%" || first === "^" || first === "&" || first === "~" || first === "|") {
        return true;
    }
    if (/^[A-Za-z]#$/.test(tok)) return true;
    if (/^[A-Z]{1,3}&[A-Z]{1,3}$/.test(tok)) return true;
    if (/^[A-Z][A-Z0-9_]+$/.test(tok)) return true;
    if (tok.indexOf("*") >= 0 && origHasStar) return true;
    return false;
}

function hasPotentialCorruptedViToken(text, original) {
    var s = String(text || "");
    if (!s || !VI_CORRUPT_SYM_TEST_RE.test(s)) return false;
    var origStr = String(original || "");
    var origHasStar = origStr.indexOf("*") >= 0;
    var masked = s
        .replace(/<\/?[a-zA-Z][^>\r\n]*>/g, " ")
        .replace(/https?:\/\/[^\s<>"'\)\]\u201D]+/gi, " ")
        .replace(/\bwww\.[^\s<>"'\)\]\u201D]+/gi, " ")
        .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, " ")
        .replace(/&(?:#[0-9]+|#x[0-9a-fA-F]+|[a-zA-Z]{2,8});/g, " ");
    var m;
    VI_CORRUPT_TOKEN_RE.lastIndex = 0;
    while ((m = VI_CORRUPT_TOKEN_RE.exec(masked)) !== null) {
        if (!isProtectedSymbolToken(m[0], origStr, origHasStar)) return true;
    }
    return false;
}

function corruptedTokenMatchScore(tok, cand, allowSingleCharPrefix) {
    if (!tok || !cand) return 0;
    var parts = tok.split(VI_CORRUPT_SYM_SPLIT_RE);
    if (parts.length !== 2) return 0;
    var prefix = parts[0];
    var suffix = parts[1];
    if (!prefix) return 0;
    var pLow = prefix.toLowerCase();
    var sLow = suffix.toLowerCase();
    var cLow = cand.toLowerCase();
    if (suffix === "") {
        var minPrefix = allowSingleCharPrefix ? 1 : 2;
        if (pLow.length < minPrefix) return 0;
        if (pLow === cLow && pLow.length >= 2) return 4;
        if (cLow.indexOf(pLow) !== 0) return 0;
        var maxExtra = allowSingleCharPrefix ? 3 : 2;
        if (cLow.length <= pLow.length || cLow.length > pLow.length + maxExtra) return 0;
        return cLow.length === tok.length ? 3 : 1;
    }
    if (pLow + sLow === cLow) return 4;
    if (cLow.indexOf(pLow) === 0 &&
        cLow.length >= pLow.length + sLow.length + 1 &&
        cLow.length <= pLow.length + sLow.length + 2 &&
        cLow.substring(cLow.length - sLow.length) === sLow) {
        return cLow.length === tok.length ? 3 : 1;
    }
    return 0;
}

function matchCorruptedTokenCasing(tok, cand, preserveExact) {
    if (!cand) return cand;
    if (preserveExact) return cand;
    var tokUpper = VI_UPPER_START_RE.test(tok);
    var candUpper = VI_UPPER_START_RE.test(cand);
    if (tokUpper && !candUpper) {
        return cand.charAt(0).toUpperCase() + cand.substring(1);
    }
    if (!tokUpper && candUpper) {
        return cand.toLowerCase();
    }
    return cand;
}

function pickUniqueCorruptedCandidate(tok, candidates, allowSingleCharPrefix) {
    var bestScore = 0;
    var bestMap = {};
    var bestList = [];
    for (var i = 0; i < candidates.length; i++) {
        var cand = candidates[i];
        var score = corruptedTokenMatchScore(tok, cand, allowSingleCharPrefix);
        if (score <= 0) continue;
        if (score > bestScore) {
            bestScore = score;
            bestMap = {};
            bestList = [];
        }
        if (score === bestScore) {
            var key = cand.toLowerCase();
            if (!bestMap[key]) {
                bestMap[key] = cand;
                bestList.push(cand);
            }
        }
    }
    return bestList.length === 1 ? bestList[0] : "";
}

function repairCorruptedVietnameseTokens(text, original, qtDraft, memoryContext) {
    var src = String(text || "");
    if (!src) return src;
    var origStr = String(original || "");
    var origHasStar = origStr.indexOf("*") >= 0;
    var qtStr = String(qtDraft || "");

    // Bảo vệ tuyệt đối HTML, URL, email, HTML entity và dấu che từ ** rời rạc
    var stash = [];
    function protect(m) {
        var token = "\uE002" + stash.length + "\uE003";
        stash.push(m);
        return token;
    }
    var out = src;
    var lowSrcRepair = out.toLowerCase();
    if (out.indexOf("<") >= 0 || lowSrcRepair.indexOf("http") >= 0 || lowSrcRepair.indexOf("www.") >= 0 || out.indexOf("@") >= 0 || out.indexOf("&") >= 0 || out.indexOf("**") >= 0) {
        out = out.replace(/<\/?[a-zA-Z][^>\r\n]*>/g, protect);
        out = out.replace(/https?:\/\/[^\s<>"'\)\]\u201D]+/gi, protect);
        out = out.replace(/\bwww\.[^\s<>"'\)\]\u201D]+/gi, protect);
        out = out.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, protect);
        out = out.replace(/&(?:#[0-9]+|#x[0-9a-fA-F]+|[a-zA-Z]{2,8});/g, protect);
        out = out.replace(/\*{2,}/g, protect);
    }

    // Thu thập từ điển tham chiếu: locked (bookLocked/entries/qtBookTargets) & qtDraft
    var lockedWordsMap = {};
    var lockedWords = [];
    var lockedNextByPrev = {};
    var lockedPrevByNext = {};
    var allLockedLower = {};
    var activeProperTargets = [];
    var activeProperSeen = {};

    function indexPhrase(phrase, nextMap, prevMap, wordMap, wordList) {
        var words = String(phrase || "").match(VI_WORD_SPAN_RE) || [];
        for (var i = 0; i < words.length; i++) {
            var w = words[i];
            if (w && !wordMap[w]) {
                wordMap[w] = true;
                wordList.push(w);
            }
            if (i > 0) {
                var pKey = words[i - 1].toLowerCase();
                if (!nextMap[pKey]) nextMap[pKey] = [];
                nextMap[pKey].push(w);
            }
            if (i + 1 < words.length) {
                var nKey = words[i + 1].toLowerCase();
                if (!prevMap[nKey]) prevMap[nKey] = [];
                prevMap[nKey].push(w);
            }
        }
    }

    function registerLockedTerm(srcKey, tgtVal, isProperKind) {
        var cleanTgt = String(tgtVal || "").replace(/\s+/g, " ").trim();
        if (!cleanTgt || containsChinese(cleanTgt)) return;
        allLockedLower[cleanTgt.toLowerCase()] = true;
        indexPhrase(cleanTgt, lockedNextByPrev, lockedPrevByNext, lockedWordsMap, lockedWords);
        if (srcKey && origStr && origStr.indexOf(srcKey) >= 0) {
            var tWords = cleanTgt.split(" ");
            if (tWords.length >= 2 && tWords.length <= 4 && cleanTgt.length >= 5 &&
                (isProperKind || VI_UPPER_START_RE.test(cleanTgt)) && !activeProperSeen[cleanTgt]) {
                activeProperSeen[cleanTgt] = true;
                activeProperTargets.push(cleanTgt);
            }
        }
    }

    if (memoryContext) {
        if (memoryContext.bookLocked) {
            for (var bk in memoryContext.bookLocked) {
                if (!Object.prototype.hasOwnProperty.call(memoryContext.bookLocked, bk)) continue;
                registerLockedTerm(bk, memoryContext.bookLocked[bk], false);
            }
        }
        var mEntries = memoryContext.entries || [];
        for (var ei = 0; ei < mEntries.length; ei++) {
            var ent = mEntries[ei];
            if (!ent || !ent.target) continue;
            var isProp = ent.kind === "name" || ent.kind === "character" || ent.kind === "place" || ent.kind === "organization";
            registerLockedTerm(ent.rawSource || "", ent.target, isProp);
        }
        var qTargets = memoryContext.qtBookTargets || [];
        for (var qti = 0; qti < qTargets.length; qti++) {
            registerLockedTerm("", qTargets[qti], false);
        }
    }

    // Bước 1: Sửa token bị dính ký tự lạ (#, @, $, %, ^, &, *, _, ~, |)
    if (VI_CORRUPT_SYM_TEST_RE.test(out)) {
        var qtWordsMap = {};
        var qtWords = [];
        var qtNextByPrev = {};
        var qtPrevByNext = {};
        if (qtStr) {
            indexPhrase(qtStr, qtNextByPrev, qtPrevByNext, qtWordsMap, qtWords);
        }

        var chapterWordsLower = {};
        var cleanMatches = out.match(VI_WORD_SPAN_RE) || [];
        for (var cwi = 0; cwi < cleanMatches.length; cwi++) {
            chapterWordsLower[cleanMatches[cwi].toLowerCase()] = true;
        }

        var tokenMatches = [];
        var tm;
        VI_CORRUPT_TOKEN_RE.lastIndex = 0;
        while ((tm = VI_CORRUPT_TOKEN_RE.exec(out)) !== null) {
            var tok = tm[0];
            if (!isProtectedSymbolToken(tok, origStr, origHasStar)) {
                tokenMatches.push({ tok: tok, start: tm.index, end: tm.index + tok.length });
            }
        }

        if (tokenMatches.length > 0) {
            var rebuilt = "";
            var cursor = 0;
            for (var ti = 0; ti < tokenMatches.length; ti++) {
                var item = tokenMatches[ti];
                var tk = item.tok;
                var beforeStr = out.substring(Math.max(0, item.start - 24), item.start);
                var afterStr = out.substring(item.end, Math.min(out.length, item.end + 24));
                var prevM = beforeStr.match(new RegExp("([" + SAN_LATIN_CHARS + "]+)\\s+$"));
                var nextM = afterStr.match(new RegExp("^\\s+([" + SAN_LATIN_CHARS + "]+)"));
                var prevW = prevM ? prevM[1].toLowerCase() : "";
                var nextW = nextM ? nextM[1].toLowerCase() : "";

                var rep = "";
                var preserveExact = false;

                // 1a. Khớp cụm 2 từ trong từ điển khóa (độ tin cậy cao nhất: vd "Lâm Ng#" -> "Lâm Ngự")
                if (prevW && lockedNextByPrev[prevW]) {
                    rep = pickUniqueCorruptedCandidate(tk, lockedNextByPrev[prevW], true);
                    if (rep) preserveExact = true;
                }
                if (!rep && nextW && lockedPrevByNext[nextW]) {
                    rep = pickUniqueCorruptedCandidate(tk, lockedPrevByNext[nextW], true);
                    if (rep) preserveExact = true;
                }
                // 1b. Khớp cụm 2 từ trong bản QT-draft
                if (!rep && prevW && qtNextByPrev[prevW]) {
                    rep = pickUniqueCorruptedCandidate(tk, qtNextByPrev[prevW], true);
                }
                if (!rep && nextW && qtPrevByNext[nextW]) {
                    rep = pickUniqueCorruptedCandidate(tk, qtPrevByNext[nextW], true);
                }
                // 1c. Khớp đơn từ trong từ điển khóa
                if (!rep && lockedWords.length > 0) {
                    rep = pickUniqueCorruptedCandidate(tk, lockedWords, false);
                    if (rep) preserveExact = VI_UPPER_START_RE.test(rep) && VI_UPPER_START_RE.test(tk);
                }
                // 1d. Khớp đơn từ trong bản QT-draft
                if (!rep && qtWords.length > 0) {
                    rep = pickUniqueCorruptedCandidate(tk, qtWords, false);
                }
                // 1e. Dự phòng an toàn cho ký tự lạ chen giữa từ tiếng Việt không mất chữ (vd: "Ng#ự" -> "Ngự", "hắ#n" -> "hắn")
                if (!rep) {
                    var parts = tk.split(VI_CORRUPT_SYM_SPLIT_RE);
                    if (parts.length === 2 && parts[0] && parts[1]) {
                        var isStarAscii = tk.indexOf("*") >= 0 && !VI_DIACRITIC_TEST_RE.test(tk);
                        if (!isStarAscii) {
                            var stripped = parts[0] + parts[1];
                            var strippedLow = stripped.toLowerCase();
                            if (chapterWordsLower[strippedLow] ||
                                (VI_DIACRITIC_TEST_RE.test(tk) && stripped.length >= 2 && stripped.length <= 8 && VI_VALID_CODA_RE.test(stripped))) {
                                rep = stripped;
                                preserveExact = true;
                            }
                        }
                    }
                }

                rebuilt += out.substring(cursor, item.start);
                rebuilt += rep ? matchCorruptedTokenCasing(tk, rep, preserveExact) : tk;
                cursor = item.end;
            }
            rebuilt += out.substring(cursor);
            out = rebuilt;
        }
    }

    // Bước 2: Khôi phục tên riêng đã khóa bị flash-lite viết lệch dấu thanh (vd: "Lâm Ngũ" -> "Lâm Ngự")
    if (activeProperTargets.length > 0) {
        var foldBuckets = {};
        for (var ai = 0; ai < activeProperTargets.length; ai++) {
            var tgt = activeProperTargets[ai];
            var fKey = foldVietnameseDiacritics(tgt);
            if (!foldBuckets[fKey]) foldBuckets[fKey] = [];
            foldBuckets[fKey].push(tgt);
        }
        var uniqueFoldTarget = {};
        var hasUniqueFold = false;
        for (var fk in foldBuckets) {
            if (!Object.prototype.hasOwnProperty.call(foldBuckets, fk)) continue;
            if (foldBuckets[fk].length === 1) {
                uniqueFoldTarget[fk] = foldBuckets[fk][0];
                hasUniqueFold = true;
            }
        }
        if (hasUniqueFold) {
            var qtLower = qtStr.toLowerCase();
            var spans = [];
            var sm;
            VI_WORD_SPAN_RE.lastIndex = 0;
            while ((sm = VI_WORD_SPAN_RE.exec(out)) !== null) {
                spans.push({
                    text: sm[0],
                    start: sm.index,
                    end: sm.index + sm[0].length,
                    fold: foldVietnameseDiacritics(sm[0])
                });
            }
            if (spans.length >= 2) {
                var outParts = [];
                var pos = 0;
                var si = 0;
                while (si < spans.length) {
                    var matchedLen = 0;
                    var matchedTarget = "";
                    for (var win = 4; win >= 2; win--) {
                        if (si + win > spans.length) continue;
                        var contiguous = true;
                        for (var cj = 0; cj < win - 1; cj++) {
                            if (out.substring(spans[si + cj].end, spans[si + cj + 1].start) !== " ") {
                                contiguous = false;
                                break;
                            }
                        }
                        if (!contiguous) continue;
                        var wFolds = [];
                        for (var fj = 0; fj < win; fj++) wFolds.push(spans[si + fj].fold);
                        var candidateTgt = uniqueFoldTarget[wFolds.join(" ")];
                        if (!candidateTgt) continue;

                        var winStart = spans[si].start;
                        var winEnd = spans[si + win - 1].end;
                        var winText = out.substring(winStart, winEnd);
                        if (winText === candidateTgt) continue;
                        if (allLockedLower[winText.toLowerCase()]) continue;
                        if (qtLower && qtLower.indexOf(winText.toLowerCase()) >= 0) continue;

                        var tgtFirstUpper = VI_UPPER_START_RE.test(candidateTgt);
                        var winFirstUpper = VI_UPPER_START_RE.test(winText);
                        if (tgtFirstUpper && !winFirstUpper) continue;

                        var tgtParts = candidateTgt.split(" ");
                        var exactWordHits = 0;
                        var allUpper = true;
                        for (var wj = 0; wj < win; wj++) {
                            if (spans[si + wj].text.toLowerCase() === tgtParts[wj].toLowerCase()) exactWordHits++;
                            if (!VI_UPPER_START_RE.test(spans[si + wj].text)) allUpper = false;
                        }
                        if (exactWordHits < 1 && !allUpper) continue;

                        matchedLen = win;
                        matchedTarget = candidateTgt;
                        break;
                    }
                    if (matchedLen > 0) {
                        outParts.push(out.substring(pos, spans[si].start));
                        outParts.push(matchedTarget);
                        pos = spans[si + matchedLen - 1].end;
                        si += matchedLen;
                    } else {
                        si++;
                    }
                }
                if (pos > 0) {
                    outParts.push(out.substring(pos));
                    out = outParts.join("");
                }
            }
        }
    }

    if (stash.length > 0) {
        out = out.replace(/\uE002(\d+)\uE003/g, function (_, idx) {
            return stash[parseInt(idx, 10)] || "";
        });
    }
    return out;
}

function copyPlainMap(dict) {
    var out = {};
    if (!dict) return out;
    for (var k in dict) {
        if (Object.prototype.hasOwnProperty.call(dict, k)) {
            out[String(k)] = (dict[k] === null || dict[k] === undefined) ? "" : String(dict[k]);
        }
    }
    return out;
}

function qtAlreadyKnowsTranslation(src, tgt, isNameKind) {
    try {
        if (typeof Qt === "undefined" || !Qt || typeof Qt.translate !== "function") return false;
        var res = Qt.translate(src, "vi", { convert_simplified: true, first_capitalize: false });
        var out = res && res.translateText ? String(res.translateText).replace(/\s+/g, " ").trim() : "";
        var want = String(tgt || "").replace(/\s+/g, " ").trim();
        if (!out || !want) return false;
        return isNameKind ? (out === want) : (out.toLowerCase() === want.toLowerCase());
    } catch (e) {
        return false;
    }
}

function qtWriteEntry(src, tgt, kind, qtNames, qtVp, bookId) {
    var canAddName = typeof localBook !== "undefined" && localBook && typeof localBook.addQtName === "function";
    var canAddVp = typeof localBook !== "undefined" && localBook && typeof localBook.addQtVietPhrase === "function";
    if (kind === "character" || kind === "place" || kind === "organization") {
        if (canAddName && !qtNames[src]) {
            try {
                localBook.addQtName(src, tgt);
                qtNames[src] = tgt;
                llmQtAppendSyncLog(bookId, src, tgt);
                return true;
            } catch (e1) {}
        }
    } else if (canAddVp && !qtVp[src] && !qtNames[src]) {
        if (!readBoolean("sync_term_to_qt", false) || String(src || "").length < 3) return false;
        try {
            localBook.addQtVietPhrase(src, tgt);
            qtVp[src] = tgt;
            llmQtAppendSyncLog(bookId, src, tgt);
            return true;
        } catch (e2) {}
    }
    return false;
}

function qtLoadPending(bookId) {
    try {
        var parsed = JSON.parse(String(localStorage.getItem(LLM_QT_PENDING_PREFIX + String(bookId)) || "{}"));
        return (parsed && typeof parsed === "object" && !Array.isArray(parsed)) ? parsed : {};
    } catch (e) {
        return {};
    }
}

function qtSavePending(bookId, pending) {
    try {
        var keys = [];
        for (var k in pending) {
            if (pending.hasOwnProperty(k)) keys.push(k);
        }
        if (keys.length > 200) {
            var trimmed = {};
            for (var i = keys.length - 200; i < keys.length; i++) trimmed[keys[i]] = pending[keys[i]];
            pending = trimmed;
        }
        localStorage.setItem(LLM_QT_PENDING_PREFIX + String(bookId), JSON.stringify(pending));
        if (typeof llmTouchBookStorage === "function") llmTouchBookStorage(bookId);
    } catch (e) {}
}

function syncItemsToQtDictionary(items, isChinese, to, bookId) {
    if (!isChinese || to !== "vi" || !readBoolean("sync_memory_to_qt", true)) return;
    if (!Array.isArray(items) || items.length === 0) return;
    var canAddName = typeof localBook !== "undefined" && localBook && typeof localBook.addQtName === "function";
    var canAddVp = typeof localBook !== "undefined" && localBook && typeof localBook.addQtVietPhrase === "function";
    if (!canAddName && !canAddVp) return;

    var minHits = Math.round(readNumber("qt_sync_min_hits", 2, 1, 5));
    var allowTermSync = readBoolean("sync_term_to_qt", false);
    var qtNames = {};
    var qtVp = {};
    try { qtNames = copyPlainMap(localBook.getQtNames()); } catch (eN) {}
    try { qtVp = copyPlainMap(localBook.getQtVietPhrases()); } catch (eV) {}

    var pending = (minHits > 1 && bookId) ? qtLoadPending(bookId) : null;
    var pendingChanged = false;
    for (var i = 0; i < items.length; i++) {
        var it = items[i];
        if (!it || !it.source || !it.target) continue;
        var src = String(it.source).trim();
        var tgt = String(it.target).trim();
        var kind = String(it.kind || "term");
        if (src.length < 2 || src.length > 20 || tgt.length < 2 || tgt.length > 60) continue;
        if (containsChinese(tgt)) continue;
        if (qtNames[src] || qtVp[src]) continue;
        var isNameKind = (kind === "character" || kind === "place" || kind === "organization");
        if (!isNameKind && (!allowTermSync || src.length < 3)) continue;
        if (qtAlreadyKnowsTranslation(src, tgt, isNameKind)) continue;

        if (pending) {
            if (!pending[src]) {
                pending[src] = { t: tgt, k: kind, n: 1 };
                pendingChanged = true;
            }
        } else {
            qtWriteEntry(src, tgt, kind, qtNames, qtVp, bookId);
        }
    }
    if (pending && pendingChanged) qtSavePending(bookId, pending);
}

// Mỗi chương: từ đang chờ nào xuất hiện lại trong nguyên văn thì +1; đủ số lần thì ghi sang QT.
function qtPromotePendingTerms(bookId, text) {
    if (!bookId || !readBoolean("sync_memory_to_qt", true)) return 0;
    var minHits = Math.round(readNumber("qt_sync_min_hits", 2, 1, 5));
    var pending = qtLoadPending(bookId);
    var hasAny = false;
    for (var pk in pending) {
        if (pending.hasOwnProperty(pk)) { hasAny = true; break; }
    }
    if (!hasAny) return 0;

    var value = String(text || "");
    var qtNames = null;
    var qtVp = null;

    var changed = false;
    var written = 0;
    for (var src in pending) {
        if (!pending.hasOwnProperty(src)) continue;
        var entry = pending[src];
        if (!entry || value.indexOf(src) < 0) continue;
        entry.n = Number(entry.n || 1) + 1;
        changed = true;
        if (entry.n >= minHits) {
            if (qtNames === null) {
                try { qtNames = copyPlainMap(localBook.getQtNames()); } catch (eN) { qtNames = {}; }
                try { qtVp = copyPlainMap(localBook.getQtVietPhrases()); } catch (eV) { qtVp = {}; }
            }
            if (qtWriteEntry(src, String(entry.t || ""), String(entry.k || "term"), qtNames, qtVp, bookId)) written++;
            delete pending[src];
        }
    }
    if (changed) qtSavePending(bookId, pending);
    return written;
}

function persistTranslationMemory(context, input, items) {
    if (!context.bookId || !Array.isArray(items) || items.length === 0) return;

    var records = [];
    var qtSyncItems = [];
    for (var i = 0; i < items.length && records.length < MAX_LEARNED_ITEMS; i++) {
        var item = items[i];
        if (!item) continue;

        var source = String(item.source || "").trim();
        var target = String(item.target || "").trim();
        if (!source || !target) continue;
        if (source.length > 80 || target.length > 160) continue;
        if (!translationIsMemoryTerm(source, target, input, context.chinese)) continue;
        if (containsChinese(target) && !translationWritesHan(context.to)) continue;
        if (context.chinese && context.to === "vi" && countForbiddenVietnamesePronouns(target) > 0) continue;

        var kind = normalizeMemoryKind(item.kind);
        if (typeof translationNormalizeEntityTarget === "function") {
            target = translationNormalizeEntityTarget(source, target, kind, context.chinese);
        }
        qtSyncItems.push({ source: source, target: target, kind: kind });
        if (context.existing[source]) continue;
        if (context.totalRows > MAX_MEMORY_ROWS) {
            try {
                var midRow = localDatabase.get(context.bookId, TRANSLATION_MEMORY_TABLE, source);
                if (midRow !== null && midRow !== undefined) {
                    context.existing[source] = true;
                    continue;
                }
            } catch (eMid) {}
        }
        var note = oneLine(String(item.note || ""));
        if (note.length > 300) note = note.substring(0, 300);

        records.push({
            key: source,
            value: JSON.stringify({ target: target, kind: kind, note: note })
        });
        context.existing[source] = true;
    }

    if (records.length > 0) {
        try {
            localDatabase.upsertAll(context.bookId, TRANSLATION_MEMORY_TABLE, records);
        } catch (e) {}
    }

    syncItemsToQtDictionary(qtSyncItems, context.chinese, context.to, context.bookId);
}

function extractTranslationMemory(model, apiKeys, original, translated, from, to, memoryPrompt, bookId, deadlineMs) {
    var sourceName = isChineseSource(original, from) ? translationLanguageName("zh") : translationLanguageName(from);
    var targetName = translationLanguageName(to);
    var instruction = "Xác định tối đa 20 tên riêng, địa danh, tổ chức, danh hiệu hoặc thuật ngữ lặp lại có độ tin cậy cao trong nguyên văn (" + sourceName + "). " +
        "Dùng đúng cách gọi tương ứng đã xuất hiện trong bản dịch (" + targetName + "). Không tự đặt tên hoặc diễn giải lại bộ nhớ hiện có. " +
        "Chỉ trả về một đối tượng JSON có mảng memory; mỗi phần tử gồm source, target, kind và note. " +
        "Mỗi source phải là chuỗi con chính xác trong NGUYÊN VĂN, viết đúng như nguyên văn. Không lấy từ thông thường. Nếu không chắc chắn thì bỏ qua mục đó.";
    if (memoryPrompt) instruction += "\n\n" + memoryPrompt;
    var userText = "NGUYÊN VĂN:\n" + String(original || "").substring(0, 6000) +
        "\n\nBẢN DỊCH:\n" + String(translated || "").substring(0, 12000);

    try {
        var analysisModel = typeof llmPickAnalysisModel === "function" ? llmPickAnalysisModel(model, apiKeys, "smart") : model;
        var response = llmRequest(
            apiKeys,
            llmBuildBody(analysisModel, instruction, userText, { temperature: 0, maxTokens: 2048, json: true, bookId: bookId, thinkingLevel: "MINIMAL", isAux: true, auxTier: "smart" }),
            30000,
            deadlineMs
        );
        if (response.error || !response.text) return [];
        var result = parseTranslationJson(stripCodeFence(response.text));
        return result && Array.isArray(result.memory) ? result.memory : [];
    } catch (e) {
        return [];
    }
}

function normalizeMemoryKind(value) {
    var kind = String(value || "term").toLowerCase();
    if (kind === "character" || kind === "place" || kind === "organization" || kind === "term") {
        return kind;
    }
    return "term";
}

function shouldRepairChinese(translated, original, from, to) {
    if (!readBoolean("retry_untranslated_chinese", true)) return false;
    if (translationWritesHan(to) || !isChineseSource(original, from)) return false;
    return countChinese(translated) > 0;
}

function repairSmallChineseWithQt(draft, to, maxFragLen, allowPartial) {
    if (to !== "vi" || typeof Qt === "undefined" || !Qt || typeof Qt.translate !== "function") return draft;
    var previous = String(draft || "");
    var matches = previous.match(HAN_FRAGMENT_RE) || [];
    if (matches.length === 0) return previous;
    var seen = {};
    var frags = [];
    for (var i = 0; i < matches.length && frags.length < MAX_CHINESE_REPAIR_FRAGMENTS; i++) {
        var f = String(matches[i] || "");
        if (!f || seen[f]) continue;
        if (maxFragLen && f.length > maxFragLen) continue;
        seen[f] = true;
        frags.push(f);
    }
    frags.sort(function (a, b) { return b.length - a.length; });
    var repaired = previous;
    for (var j = 0; j < frags.length; j++) {
        var frag = frags[j];
        try {
            var res = Qt.translate(frag, "vi", { convert_simplified: true, first_capitalize: false });
            var rep = res && res.translateText ? String(res.translateText).trim() : "";
            if (rep && (countChinese(rep) === 0 || (allowPartial && countChinese(rep) < countChinese(frag)))) {
                repaired = replaceChineseFragment(repaired, frag, rep);
            }
        } catch (e) {}
    }
    return repaired;
}

function repairRemainingChineseWithBaidu(draft, to, deadlineMs) {
    if (typeof baiduTranslateText !== "function") return draft;
    var now = new Date().getTime();
    if (deadlineMs && (Number(deadlineMs) - now) < 6000) return draft;
    var previous = String(draft || "");
    var matches = previous.match(HAN_FRAGMENT_RE) || [];
    if (matches.length === 0) return previous;
    var seen = {};
    var frags = [];
    for (var i = 0; i < matches.length && frags.length < 20; i++) {
        var f = String(matches[i] || "");
        if (!f || seen[f]) continue;
        seen[f] = true;
        frags.push(f);
    }
    if (frags.length === 0) return previous;
    try {
        var res = baiduTranslateText(frags.join("\n"), "zh", to);
        if (!res || !res.text) return previous;
        var outLines = String(res.text).replace(/\r\n/g, "\n").split("\n");
        if (outLines.length !== frags.length) return previous;
        var pairs = [];
        for (var j = 0; j < frags.length; j++) {
            var rep = String(outLines[j] || "").trim();
            if (rep && countChinese(rep) === 0) {
                pairs.push({ frag: frags[j], rep: rep });
            }
        }
        pairs.sort(function (a, b) { return b.frag.length - a.frag.length; });
        var repaired = previous;
        for (var k = 0; k < pairs.length; k++) {
            repaired = replaceChineseFragment(repaired, pairs[k].frag, pairs[k].rep);
        }
        return repaired;
    } catch (e) {
        return previous;
    }
}

function filterCompactMemoryForFragments(compactPrompt, items) {
    if (!compactPrompt || !Array.isArray(items) || items.length === 0) return "";
    var haystack = "";
    for (var i = 0; i < items.length; i++) {
        haystack += " " + String(items[i].fragment || "") + " " + String(items[i].context || "");
    }
    var lines = String(compactPrompt).split("\n");
    var kept = [];
    for (var j = 0; j < lines.length; j++) {
        var line = lines[j];
        var eqIdx = line.indexOf("=");
        if (eqIdx <= 0) continue;
        var src = line.substring(0, eqIdx).trim();
        if (src && haystack.indexOf(src) >= 0) kept.push(line);
    }
    if (kept.length === 0) return "";
    return "BỘ NHỚ HIỆN CÓ (source=target):\n" + kept.join("\n");
}

function repairRemainingChinese(model, apiKeys, draft, to, memoryPrompt, maxOutputTokens, bookId, repairTimeoutMs, deadlineMs) {
    var previous = String(draft || "");
    var matches = previous.match(HAN_FRAGMENT_RE) || [];
    var seen = {};
    var items = [];

    for (var index = 0; index < matches.length; index++) {
        var fragment = String(matches[index] || "");
        if (!fragment || seen[fragment]) continue;
        seen[fragment] = true;
        items.push({
            id: String(items.length),
            fragment: fragment,
            context: chineseFragmentContext(previous, fragment)
        });
        if (items.length >= MAX_CHINESE_REPAIR_FRAGMENTS) break;
    }

    if (items.length === 0) return previous;

    var filteredMemory = filterCompactMemoryForFragments(memoryPrompt, items);
    var replacements = translateChineseFragmentsOnce(
        model,
        apiKeys,
        items,
        to,
        filteredMemory,
        maxOutputTokens,
        bookId,
        repairTimeoutMs,
        deadlineMs
    );
    if (!replacements) return previous;

    // Longest first so a short fragment never splits a longer one that contains it; a
    // fragment the model failed on stays as it was instead of discarding every fix.
    items.sort(function (a, b) { return b.fragment.length - a.fragment.length; });
    var repaired = previous;
    for (var itemIndex = 0; itemIndex < items.length; itemIndex++) {
        var item = items[itemIndex];
        var replacement = replacements[item.id];
        if (!replacement || countChinese(replacement) > 0) continue;
        repaired = replaceChineseFragment(repaired, item.fragment, replacement);
    }
    return repaired;
}

// Chinese needs no spaces, so "Hoàng玉" must become "Hoàng Ngọc", not "HoàngNgọc".
function replaceChineseFragment(text, fragment, replacement) {
    var parts = text.split(fragment);
    var result = parts[0];
    for (var i = 1; i < parts.length; i++) {
        var before = result.charAt(result.length - 1);
        var after = parts[i].charAt(0);
        var value = replacement;
        if (/[0-9A-Za-z\u00c0-\u024f\u1e00-\u1eff\u3011\]\)\u201D]/.test(before)) value = " " + value;
        if (/[0-9A-Za-z\u00c0-\u024f\u1e00-\u1eff]/.test(after)) value += " ";
        result += value + parts[i];
    }
    return result;
}

function chineseFragmentContext(text, fragment) {
    var value = String(text || "");
    var position = value.indexOf(fragment);
    if (position < 0) return fragment;
    var start = Math.max(0, position - CHINESE_FRAGMENT_CONTEXT_LENGTH);
    var end = Math.min(value.length, position + fragment.length + CHINESE_FRAGMENT_CONTEXT_LENGTH);
    return value.substring(start, end);
}

function translateChineseFragmentsOnce(model, apiKeys, items, to, memoryPrompt, maxOutputTokens, bookId, repairTimeoutMs, deadlineMs) {
    var instruction = "Dịch mọi cụm tiếng Trung được cung cấp sang " + translationLanguageName(to) + " tự nhiên để chèn vào bản dịch văn học hiện có. " +
        "Chỉ dùng ngữ cảnh của từng mục để xác định nghĩa và tên riêng; không dịch hoặc trả lại phần ngữ cảnh. " +
        "Chỉ trả về một đối tượng JSON hợp lệ, không dùng Markdown, theo đúng cấu trúc: " +
        '{"items":[{"id":"0","translation":"phần thay thế đã dịch"}]}. ' +
        "Trả về mỗi id đầu vào đúng một lần. Mỗi translation chỉ được chứa phần thay thế cho cụm tương ứng.";
    if (memoryPrompt) instruction += "\n\n" + memoryPrompt;
    if (to === "vi") instruction += "\n\n" + buildCompactPronounLock();

    try {
        var response;
        var useDs = typeof llmHasDeepSeek === "function" && llmHasDeepSeek() && readBoolean("deepseek_context_engine", false);
        var reqBodyItems = JSON.stringify({ items: items });
        var reqTimeout = repairTimeoutMs || 30000;
        var analysisModel = typeof llmPickAnalysisModel === "function" ? llmPickAnalysisModel(model, apiKeys, "smart") : LLM_ANALYSIS_MODEL;
        if (useDs) {
            response = llmDeepSeekRequest(
                instruction,
                reqBodyItems,
                { temperature: 0, maxTokens: Math.min(maxOutputTokens || 4096, 4096), json: true, deadlineMs: deadlineMs },
                reqTimeout
            );
            if ((!response || response.error) && Array.isArray(apiKeys) && apiKeys.length > 0) {
                response = llmRequest(
                    apiKeys,
                    llmBuildBody(analysisModel, instruction, reqBodyItems, {
                        temperature: 0,
                        maxTokens: Math.min(maxOutputTokens || 4096, 4096),
                        json: true,
                        bookId: bookId,
                        thinkingLevel: "MINIMAL",
                        isAux: true,
                        auxTier: "smart"
                    }),
                    reqTimeout,
                    deadlineMs
                );
            }
        } else {
            response = llmRequest(
                apiKeys,
                llmBuildBody(analysisModel, instruction, reqBodyItems, {
                    temperature: 0,
                    maxTokens: Math.min(maxOutputTokens || 4096, 4096),
                    json: true,
                    bookId: bookId,
                    thinkingLevel: "MINIMAL",
                    isAux: true
                }),
                reqTimeout,
                deadlineMs
            );
        }
        if (response.error) return null;

        var output = stripCodeFence(response.text).trim();
        if (!output) return null;

        var parsed = parseTranslationJson(output);
        if (!parsed || !Array.isArray(parsed.items)) return null;

        var replacements = {};
        for (var index = 0; index < parsed.items.length; index++) {
            var translatedItem = parsed.items[index];
            if (!translatedItem || translatedItem.id === undefined) continue;
            var id = String(translatedItem.id);
            var translation = String(translatedItem.translation || "").trim();
            if (translation) replacements[id] = translation;
        }
        return replacements;
    } catch (e) {
        return null;
    }
}

function containsChinese(value) {
    return HAN_CHAR_TEST_RE.test(String(value || ""));
}

function countChinese(value) {
    var matches = String(value || "").match(HAN_CHAR_COUNT_RE);
    return matches ? matches.length : 0;
}

function oneLine(value) {
    return String(value || "").replace(/[\r\n\t]+/g, " ").trim();
}

function isChineseSource(text, from) {
    return translationIsChineseSource(text, from);
}

function readConfig(key, fallback) {
    try {
        var value = localConfig.getItem(translationConfigKey(key));
        if (value === null || value === undefined) return fallback;
        var text = String(value);
        return text.trim() === "" ? fallback : text;
    } catch (e) {
        return fallback;
    }
}

function readCurrentBookId() {
    try {
        var info = localBook.getInfo();
        if (info && info.id) return String(info.id);
    } catch (e) {}
    return "";
}

function readBookCustomInstruction() {
    try {
        var info = localBook.getInfo();
        if (info && info.id) {
            var key = translationBookPromptConfigKey(String(info.id));
            return readConfig(key, "").trim();
        }
    } catch (e) {}
    return "";
}

function readBoolean(key, fallback) {
    return readConfig(key, fallback ? "true" : "false") === "true";
}

function readApiKeys() {
    return llmReadGeminiKeys();
}


function readNumber(key, fallback, min, max) {
    var value = parseFloat(readConfig(key, String(fallback)));
    if (isNaN(value)) value = fallback;
    if (value < min) value = min;
    if (value > max) value = max;
    return value;
}


function buildInstruction(text, from, to, source, style, customInstruction, memoryPrompt, qtPolishOpts) {
    var chineseSource = isChineseSource(text, from);
    var sourceLanguage = translationLanguageName(from);
    var targetLanguage = translationLanguageName(to);
    // Genre styles are written for Vietnamese output; the generic style fits any target.
    var styleId = translationResolveStyle(style, chineseSource);
    var stylePrompt = to === "vi" || styleId === "tu-nhien" ? loadTranslationStylePrompt(styleId) : "";
    if (stylePrompt) {
        stylePrompt = stylePrompt.split("{target_language}").join(targetLanguage);
        var note = translationNonChineseNote(chineseSource);
        if (note) stylePrompt += "\n" + note;
    }
    var sourcePrompt = "";
    if (source === "chapterContent") {
        sourcePrompt = "Viết văn xuôi trôi chảy, phù hợp với một chương truyện.";
    } else if (source === "tableOfContent") {
        sourcePrompt = "Giữ nguyên số thứ tự chương và dịch tiêu đề ngắn gọn.";
    } else if (source === "detail") {
        sourcePrompt = "Giữ nguyên các nhãn thông tin và mọi cấu trúc HTML.";
    } else if (source === "discovery") {
        sourcePrompt = "Dịch tiêu đề, thẻ và mô tả ngắn một cách súc tích.";
    }
    var isStandaloneCustomPrompt = customInstruction &&
        (/^\s*<prompt[\s>]/i.test(customInstruction) || /<\/(?:prompt|role|instructions|constraints)>/i.test(customInstruction));

    if (!isStandaloneCustomPrompt && (source === "tableOfContent" || source === "detail" || source === "discovery")) {
        var shortTask = source === "tableOfContent"
            ? "Giữ nguyên số thứ tự chương và dịch tiêu đề ngắn gọn, chuẩn xác."
            : (source === "detail"
                ? "Giữ nguyên các nhãn thông tin và mọi cấu trúc HTML."
                : "Dịch tiêu đề, thẻ và mô tả ngắn một cách súc tích.");
        var shortPrompt = "Dịch từ " + sourceLanguage + " sang " + targetLanguage + ". " + shortTask +
            " Không thêm giải thích hay Markdown; không để sót ngôn ngữ gốc.";
        if (customInstruction) shortPrompt += "\n\nYÊU CẦU RIÊNG:\n" + customInstruction;
        if (memoryPrompt) shortPrompt += "\n\n" + memoryPrompt;
        return shortPrompt;
    }

    var isQtTemplate = Boolean(qtPolishOpts && qtPolishOpts.enabled && !isStandaloneCustomPrompt);
    var template;
    if (isStandaloneCustomPrompt) {
        // Khi người dùng dán full XML prompt vào "Yêu cầu dịch riêng cho truyện":
        // Dùng trực tiếp prompt đó cho RIÊNG truyện này, bỏ qua system_prompt & style mặc định để tránh xung đột luật và tiết kiệm token.
        template = customInstruction;
        if (sourcePrompt && template.indexOf("{source_prompt}") < 0) {
            template += "\n\n<source_task>" + sourcePrompt + "</source_task>";
        }
        if (memoryPrompt && template.indexOf("{memory_prompt}") < 0) {
            template += "\n\n<glossary>\n" + memoryPrompt + "\n</glossary>";
        }
    } else if (isQtTemplate) {
        template = "CHẾ ĐỘ BIÊN TẬP BẢN DỊCH THÔ QUICKTRANSLATOR (QT-POLISH):\n" +
            (qtPolishOpts.rawMode === "mixed"
                ? "Đầu vào là bản dịch thô tiếng Việt từ QuickTranslator/VietPhrase (một vài dòng sót nhiều chữ Hán đã được thay trực tiếp bằng nguyên văn tiếng Trung). "
                : (qtPolishOpts.includeRaw
                    ? "Đầu vào gồm <raw_chinese> (nguyên văn để đối chiếu câu tối nghĩa) và <qt_draft> (bản convert QuickTranslator/VietPhrase). "
                    : "Đầu vào đã là bản dịch thô tiếng Việt (convert) từ QuickTranslator/VietPhrase, KHÔNG phải nguyên văn tiếng Trung. ")) +
            "Nhiệm vụ: viết lại toàn bộ thành văn xuôi tiếng Việt mượt mà, đọc lâu và nghe TTS êm tai.\n" +
            "- Đảo lại trật tự ngữ pháp convert tiếng Trung sang tiếng Việt thuần khiết, bỏ mùi dịch máy; KHÔNG chép nguyên xi bản convert và KHÔNG thêm/bớt/tóm tắt tình tiết.\n" +
            "- Mỗi câu/đoạn trong đầu vào chỉ biên tập đúng MỘT LẦN theo đúng trình tự; TUYỆT ĐỐI KHÔNG lặp lại câu đã viết ở đoạn trước hay diễn đạt lại cùng một ý hai lần.\n" +
            "- Giữ đúng ranh giới từng đoạn xuống dòng (KHÔNG gộp nhiều đoạn thành một), giữ nguyên ngoặc thoại “...” và khung hệ thống 【...】/[...], giữ nhất quán tên nhân vật/địa danh/thuật ngữ từ bản QT (tên phương Tây dùng dạng phổ thông), dịch nốt chữ Hán còn sót, tránh convert cứng \"đem ... mà ...\".\n" +
            "- Giữ chính xác các danh hiệu, chức nghiệp, kỹ năng, đạo cụ và tên riêng đã dịch chuẩn trong bản QT và <glossary>; CẤM tự đoán chữ đồng âm hay đổi sang từ khác (vd: cấm tự đổi \"Thần thâu\" thành \"Thần Túy\").\n" +
            "- Biên tập ĐẦY ĐỦ 100% từ dòng đầu tiên đến tận câu cuối cùng của đầu vào (kể cả đoạn kết chương, thông báo hệ thống cuối chương hay lời tác giả); TUYỆT ĐỐI KHÔNG dừng sớm hay cắt bớt đoạn cuối.\n\n" +
            "{style_prompt}\n\n{custom_instruction}\n\n{memory_prompt}\n\n" +
            "Chỉ trả về bản biên tập tiếng Việt hoàn chỉnh, không lặp lại thẻ <raw_chinese>/<qt_draft> và không giải thích.";
    } else {
        template = readConfig("system_prompt", translationDefaultSystemPrompt());
        // Bảo đảm không bao giờ mất bộ nhớ dịch nếu người dùng sửa system_prompt mà quên biến {memory_prompt}
        if (memoryPrompt && template.indexOf("{memory_prompt}") < 0) {
            template += "\n\n" + memoryPrompt;
        }
    }

    var values = {
        source_language: sourceLanguage,
        target_language: targetLanguage,
        style_prompt: stylePrompt ? "PHONG CÁCH DỊCH TRUYỆN:\n" + stylePrompt : "",
        source_prompt: sourcePrompt,
        custom_instruction: (!isStandaloneCustomPrompt && customInstruction) ? "YÊU CẦU RIÊNG:\n" + customInstruction : "",
        memory_prompt: memoryPrompt || ""
    };
    for (var key in values) {
        if (values.hasOwnProperty(key)) {
            template = template.split("{" + key + "}").join(values[key]);
        }
    }
    // Appended outside the editable template so customized system prompts get it too.
    if (translationSourceDiffers(text, from, to)) {
        if (isQtTemplate) {
            template += "\n\nKhông để sót chữ Hán; không chèn nguyên văn hoặc chú thích trong ngoặc.";
        } else {
            template += "\n\nBẮT BUỘC VỀ NGÔN NGỮ: mọi câu trong bản dịch phải viết bằng " + targetLanguage +
                ", kể cả tiêu đề, lời tác giả, lời nhắn, quảng cáo, ghi chú và thông báo hệ thống. ";
            if (chineseSource && !translationWritesHan(to)) {
                template += "Không để sót bất kỳ chữ Hán nào; " +
                    (to === "vi"
                        ? "tên riêng Trung Quốc chưa có trong bộ nhớ thì phiên âm Hán Việt. "
                        : "tên riêng chưa có trong bộ nhớ thì phiên âm theo quy ước phổ biến của " + targetLanguage + ". ");
            } else {
                template += "Không để sót câu hoặc cụm từ nào bằng ngôn ngữ gốc. ";
            }
            template += "Không chèn nguyên văn hoặc chú thích trong ngoặc.";
            if (source === "chapterContent") {
                template += " Mỗi câu chỉ dịch đúng một lần, không lặp lại câu hay diễn đạt lại cùng một ý hai lần.";
            }
        }
    }
    return String(template).replace(/\n{3,}/g, "\n\n").trim();
}

function loadTranslationStylePrompt(style) {
    var selected = String(style || "");
    try {
        var stored = localDatabase.get(TRANSLATION_PROMPT_SCOPE, TRANSLATION_PROMPT_TABLE, selected);
        if (stored !== null && stored !== undefined) {
            return String(stored).trim();
        }
    } catch (e) {}
    var prompts = translationDefaultPrompts();
    return prompts[selected] || prompts["tu-nhien"];
}



function stripOuterCodeFence(text) {
    var value = String(text || "").trim();
    var exact = value.match(/^```[^\r\n]*\r?\n([\s\S]*?)\r?\n```$/);
    return exact ? exact[1].trim() : value;
}

function stripCodeFence(text) {
    var value = stripOuterCodeFence(text);
    if (value !== String(text || "").trim()) return value;
    var embedded = value.match(/```[^\r\n]*\r?\n([\s\S]*?)\r?\n```/);
    return embedded ? embedded[1] : value;
}

function restoreLineTaggedOutput(output, originalLines) {
    var lines = String(output || "").replace(/\r\n/g, "\n").split("\n");
    var mapped = {};
    var matchedCount = 0;
    for (var i = 0; i < lines.length; i++) {
        var m = lines[i].match(/^\s*\[L(\d+)\]\s*(.*)$/);
        if (m) {
            var idx = parseInt(m[1], 10);
            if (!isNaN(idx) && idx >= 0 && idx < originalLines.length) {
                mapped[idx] = m[2];
                matchedCount++;
            }
        }
    }
    if (matchedCount > 0) {
        var result = [];
        for (var j = 0; j < originalLines.length; j++) {
            result.push(mapped[j] !== undefined ? mapped[j] : originalLines[j]);
        }
        return result.join("\n");
    }
    // Fallback: xóa tag [L\d+] và cân bằng số dòng theo originalLines
    var cleaned = [];
    for (var k = 0; k < lines.length; k++) {
        cleaned.push(lines[k].replace(/^\s*\[L\d+\]\s*/, ""));
    }
    if (cleaned.length < originalLines.length) {
        for (var pad = cleaned.length; pad < originalLines.length; pad++) {
            cleaned.push(originalLines[pad]);
        }
    } else if (cleaned.length > originalLines.length) {
        cleaned = cleaned.slice(0, originalLines.length);
    }
    return cleaned.join("\n");
}

function adjacentContextLine(lines, idx, step, maxChars) {
    var limit = maxChars || 180;
    for (var k = idx + step; k >= 0 && k < lines.length && Math.abs(k - idx) <= 3; k += step) {
        var s = String(lines[k] || "").trim();
        if (!s) continue;
        if (s.length <= limit) return s;
        return step < 0 ? ("..." + s.substring(s.length - limit).trim()) : (s.substring(0, limit).trim() + "...");
    }
    return "";
}

function filterCompactMemoryByTargets(compactPrompt, haystack) {
    if (!compactPrompt || !haystack) return "";
    var lowHay = String(haystack).toLowerCase();
    var lines = String(compactPrompt).split("\n");
    var kept = [];
    for (var i = 0; i < lines.length; i++) {
        var eq = lines[i].indexOf("=");
        if (eq <= 0) continue;
        var tgt = lines[i].substring(eq + 1).trim();
        if (tgt && lowHay.indexOf(tgt.toLowerCase()) >= 0) kept.push(lines[i]);
    }
    return kept.length > 0 ? ("BỘ NHỚ HIỆN CÓ (source=target):\n" + kept.join("\n")) : "";
}

function hasRetryMarker(text) {
    return /(?:\[|\u3010)\s*RETRY\s*(?:\]|\u3011)/i.test(String(text || ""));
}

function repairRetryMarkerLines(model, apiKeys, draft, original, to, memoryPrompt, maxOutputTokens, bookId, timeoutMs, deadlineMs) {
    var outLines = String(draft || "").replace(/\r\n/g, "\n").split("\n");
    var srcLines = String(original || "").replace(/\r\n/g, "\n").split("\n");
    var sameCount = outLines.length === srcLines.length;

    var outNonEmpty = [];
    var srcNonEmpty = [];
    if (!sameCount) {
        for (var oi = 0; oi < outLines.length; oi++) {
            if (String(outLines[oi] || "").trim()) outNonEmpty.push(oi);
        }
        for (var si = 0; si < srcLines.length; si++) {
            if (String(srcLines[si] || "").trim()) srcNonEmpty.push(String(srcLines[si] || "").trim());
        }
    }
    var canAlignNonEmpty = !sameCount && outNonEmpty.length === srcNonEmpty.length && outNonEmpty.length > 0;

    var retryItems = [];
    for (var i = 0; i < outLines.length; i++) {
        if (!hasRetryMarker(outLines[i])) continue;
        var srcLine = "";
        if (sameCount) {
            srcLine = String(srcLines[i] || "").trim();
        } else if (canAlignNonEmpty) {
            var nePos = outNonEmpty.indexOf(i);
            if (nePos >= 0) srcLine = srcNonEmpty[nePos];
        }
        var prevLine = adjacentContextLine(outLines, i, -1, 180);
        var nextLine = adjacentContextLine(outLines, i, 1, 180);
        retryItems.push({
            id: String(i),
            lineIndex: i,
            source: srcLine,
            before: prevLine,
            after: nextLine
        });
    }
    if (retryItems.length === 0) return draft;

    var instruction = "Các dòng dưới đây trong bản dịch trước bị đánh dấu lỗi [RETRY]. " +
        "Hãy dịch chính xác trường source sang " + translationLanguageName(to) + " khớp mạch văn với before và after. " +
        "Chỉ trả về DUY NHẤT một đối tượng JSON hợp lệ (không Markdown): " +
        '{"items":[{"id":"0","translation":"dòng đã dịch hoàn chỉnh"}]}. ' +
        "Không được chứa [RETRY] và không để sót chữ Hán.";
    if (memoryPrompt) instruction += "\n\n" + memoryPrompt;
    if (to === "vi") instruction += "\n\n" + buildCompactPronounLock();

    var replacements = null;
    try {
        var response = null;
        var useDsRetry = typeof llmHasDeepSeek === "function" && llmHasDeepSeek() && readBoolean("deepseek_context_engine", false);
        var analysisModel = typeof llmPickAnalysisModel === "function" ? llmPickAnalysisModel(model, apiKeys, "smart") : LLM_ANALYSIS_MODEL;
        if (useDsRetry) {
            response = llmDeepSeekRequest(
                instruction,
                JSON.stringify({ items: retryItems }),
                { temperature: 0.1, maxTokens: Math.min(maxOutputTokens || 4096, 4096), json: true, deadlineMs: deadlineMs },
                timeoutMs || 25000
            );
        }
        if (!response || response.error) {
            response = llmRequest(
                apiKeys,
                llmBuildBody(analysisModel, instruction, JSON.stringify({ items: retryItems }), {
                    temperature: 0.1,
                    maxTokens: Math.min(maxOutputTokens || 4096, 4096),
                    json: true,
                    bookId: bookId,
                    thinkingLevel: "MINIMAL",
                    isAux: true,
                    auxTier: "smart"
                }),
                timeoutMs || 25000,
                deadlineMs
            );
        }
        if (response && !response.error && response.text) {
            var parsed = parseTranslationJson(stripCodeFence(response.text));
            if (parsed && Array.isArray(parsed.items)) {
                replacements = {};
                for (var p = 0; p < parsed.items.length; p++) {
                    var it = parsed.items[p];
                    if (it && it.id !== undefined && it.translation) {
                        var tr = sanitizeTranslationOutput(String(it.translation), "", to).replace(/(?:\[|\u3010)\s*RETRY\s*(?:\]|\u3011)/gi, "").trim();
                        if (tr) replacements[String(it.id)] = tr;
                    }
                }
            }
        }
    } catch (e) {}

    for (var r = 0; r < retryItems.length; r++) {
        var item = retryItems[r];
        var rep = replacements ? replacements[item.id] : "";
        if (rep) {
            outLines[item.lineIndex] = rep;
        } else {
            // Chặn rò rỉ [RETRY] tuyệt đối: gỡ marker hoặc dùng dòng nguồn để bước sửa Hán tự xử lý tiếp
            var stripped = outLines[item.lineIndex].replace(/(?:\[|\u3010)\s*RETRY\s*(?:\]|\u3011)/gi, "").trim();
            outLines[item.lineIndex] = stripped || item.source || "";
        }
    }
    return outLines.join("\n");
}


function repairLeakedPronounLines(model, apiKeys, draft, to, memoryPrompt, maxOutputTokens, bookId, timeoutMs, deadlineMs) {
    var outLines = String(draft || "").replace(/\r\n/g, "\n").split("\n");
    var leakedItems = [];
    var leakHaystack = "";
    for (var i = 0; i < outLines.length; i++) {
        if (countForbiddenVietnamesePronouns(outLines[i]) <= 0) continue;
        leakHaystack += " " + outLines[i];
        leakedItems.push({
            id: String(i),
            text: outLines[i],
            before: adjacentContextLine(outLines, i, -1, 160),
            after: adjacentContextLine(outLines, i, 1, 160)
        });
    }
    if (leakedItems.length === 0) return { text: draft, fixedCount: 0 };

    var instruction = "Các dòng dưới đây bị lọt đại từ tiếng Việt bị cấm (tôi, tớ, cậu, chị/em, anh/em, chú/cháu, bác/cháu, anh ấy, cô ấy, chúng tôi, các bạn...). " +
        "Hãy viết lại đúng trường text bằng tiếng Việt giữ nguyên nghĩa và mạch văn với before/after, nhưng thay sạch toàn bộ đại từ bị cấm theo <hard_pronoun_lock> (tuyệt đối giữ đúng vai vế, KHÔNG đổi sang chị/em hay anh/em). " +
        "Chỉ trả về DUY NHẤT 1 đối tượng JSON hợp lệ (không Markdown): " +
        '{"items":[{"id":"0","translation":"dòng đã sửa sạch đại từ"}]}.';
    var filteredMem = filterCompactMemoryByTargets(memoryPrompt, leakHaystack);
    if (filteredMem) instruction += "\n\n" + filteredMem;
    instruction += "\n\n" + buildCompactPronounLock();

    var fixedCount = 0;
    try {
        var analysisModel = typeof llmPickAnalysisModel === "function" ? llmPickAnalysisModel(model, apiKeys, "smart") : LLM_ANALYSIS_MODEL;
        var response = llmRequest(
            apiKeys,
            llmBuildBody(analysisModel, instruction, JSON.stringify({ items: leakedItems }), {
                temperature: 0.1,
                maxTokens: Math.min(maxOutputTokens || 4096, 4096),
                json: true,
                bookId: bookId,
                thinkingLevel: "MINIMAL",
                isAux: true,
                auxTier: "smart"
            }),
            timeoutMs || 25000,
            deadlineMs
        );
        if (response && !response.error && response.text) {
            var parsed = parseTranslationJson(stripCodeFence(response.text));
            if (parsed && Array.isArray(parsed.items)) {
                var repMap = {};
                for (var p = 0; p < parsed.items.length; p++) {
                    var it = parsed.items[p];
                    if (it && it.id !== undefined && it.translation) {
                        repMap[String(it.id)] = sanitizeTranslationOutput(String(it.translation), "", to);
                    }
                }
                for (var r = 0; r < leakedItems.length; r++) {
                    var item = leakedItems[r];
                    var lineIdx = parseInt(item.id, 10);
                    var rep = repMap[item.id];
                    if (!isNaN(lineIdx) && rep && !containsChinese(rep) &&
                        countForbiddenVietnamesePronouns(rep) < countForbiddenVietnamesePronouns(outLines[lineIdx])) {
                        outLines[lineIdx] = rep;
                        fixedCount++;
                    }
                }
            }
        }
    } catch (e) {}
    return { text: outLines.join("\n"), fixedCount: fixedCount };
}

function countTermOccurrences(haystack, needle, maxCount) {
    var hay = String(haystack || "");
    var ndl = String(needle || "");
    if (!hay || !ndl) return 0;
    var cap = maxCount || 30;
    var count = 0;
    var pos = 0;
    while (count < cap) {
        var idx = hay.indexOf(ndl, pos);
        if (idx < 0) break;
        count++;
        pos = idx + ndl.length;
    }
    return count;
}

function buildProsePolishExamples(compact) {
    if (compact) {
        return "<prose_examples>\n" +
            "MẪU BIÊN TẬP VĂN PHONG (học nhịp câu & thoát convert, KHÔNG chép lại):\n" +
            "- Convert: \"Hắn tiến hành quan sát một phen, không khỏi lộ ra một tia kinh ngạc biểu tình.\" -> Chuẩn: \"Hắn quan sát một lượt, thoáng lộ vẻ kinh ngạc.\"\n" +
            "- Convert: \"Tuy rằng trong lòng có chút bất an, nhưng mà vẫn là quyết định đi tới nhìn xem.\" -> Chuẩn: \"Tuy trong lòng hơi bất an, nhưng ta vẫn quyết định tới xem thử.\"\n" +
            "- Convert: \"“Ngươi cái này gia hỏa, thật là làm cho người ta không nói nên lời.”\" -> Chuẩn: \"“Cái tên này, thật khiến người ta cạn lời.”\"\n" +
            "</prose_examples>";
    }
    return "<prose_examples>\n" +
        "MẪU BIÊN TẬP VĂN PHONG (học nhịp câu & cách thoát convert, KHÔNG chép lại):\n" +
        "- Convert: \"Hắn tiến hành quan sát một phen, không khỏi lộ ra một tia kinh ngạc biểu tình.\"\n" +
        "  Chuẩn: \"Hắn quan sát một lượt, thoáng lộ vẻ kinh ngạc.\"\n" +
        "- Convert: \"Đối với chuyện này mà nói, trong lòng ta tuy rằng có chút bất an, nhưng mà vẫn là quyết định đi tới nhìn xem.\"\n" +
        "  Chuẩn: \"Chuyện này tuy khiến lòng ta hơi bất an, nhưng ta vẫn quyết định tới xem thử.\"\n" +
        "- Convert: \"Chỉ thấy kia bóng đen lấy một loại cực kỳ quỷ dị tốc độ hướng về phía hắn đánh tới.\"\n" +
        "  Chuẩn: \"Bóng đen kia lao thẳng về phía hắn với tốc độ quỷ dị.\"\n" +
        "- Convert: \"“Ngươi cái này gia hỏa, thật là làm cho người ta không nói nên lời.” Nàng trợn mắt nhìn hắn một cái nói.\"\n" +
        "  Chuẩn: \"“Cái tên này, thật khiến người ta cạn lời.” Nàng lườm hắn một cái.\"\n" +
        "</prose_examples>";
}

function buildHardPronounLock(compact) {
    var base = "<hard_pronoun_lock>\n" +
        "LUẬT TỐI THƯỢNG VỀ ĐẠI TỪ, TỪ ĐIỂN & CHÍNH TẢ (VỀ ĐẠI TỪ: GHI ĐÈ MỌI CHỈ DẪN PHÍA TRÊN, KỂ CẢ STYLE, GLOSSARY VÀ STORY_STATE):\n" +
        "1. BẢNG ÁNH XẠ CỨNG 1-1 (ÁP DỤNG MỌI NGỮ CẢNH: đối thoại, tỏ tình, độc thoại nội tâm, suy nghĩ, gia đình, học đường, khung chat, thông báo hệ thống, lời tác giả):\n" +
        "   - 我 -> ta | 你 -> ngươi | 您 -> ngài\n" +
        "   - 我们/咱们 -> chúng ta | 你们 -> các ngươi | 您们 -> các ngài\n" +
        "   - 他 -> hắn (hoặc y/gã/lão) | 她 -> nàng hoặc cô | 他们/她们 -> bọn họ | 自己 -> bản thân/chính mình | 人家 -> người ta\n" +
        "   (Chỉ giữ trẫm/thần/bổn cung/nô tỳ/thuộc hạ/mạt tướng/thiếp thân/bần đạo/lão phu/bổn tọa/tại hạ khi nguyên văn viết đúng chữ 朕/臣/本宫/奴婢/属下/末将/妾身/贫道/老夫/本座/在下; hễ là 我/你 bắt buộc dịch ta/ngươi.)\n" +
        "2. TỪ CẤM TUYỆT ĐỐI (CẤM DÙNG LÀM ĐẠI TỪ NHÂN XƯNG):\n" +
        "   - Cấm ngôi 1 & 2: tôi, tớ, cậu, mình, bạn, anh/em, chị/em, chú/cháu, bác/cháu, bố/con (tuyệt đối KHÔNG tự suy diễn vai vế Việt Nam thay cho 我/你, kể cả khi là cha con/anh em/chị em), tao, mày, chúng tôi, chúng mình, tụi mình, bọn tôi, các bạn, bọn em.\n" +
        "   - Cấm ngôi 3: anh ấy, anh ta, cậu ấy, cậu ta, cô ấy, cô ta, chị ấy, chị ta, ông ấy, ông ta, bà ấy, bà ta, em ấy, em ta, anh chàng, cô nàng.\n" +
        "3. DANH XƯNG, TỪ ĐIỂN & CHÍNH TẢ:\n" +
        "   - Giữ [Họ/Tên + hậu tố viết thường] (Lâm ca, Phùng lão sư, Trương đội, Vương tổng, Tô sư tỷ) và [tiền tố viết thường + Họ] (lão Vương, tiểu Trần).\n" +
        "   - Chuẩn học đường/xã hội: 学长=học trưởng, 学姐=học tỷ, 学弟=học đệ, 学妹=học muội, 小哥=tiểu ca, 大叔=đại thúc. CẤM bịa từ giả Hán Việt (học nữ, thủ cơ, điện thê).\n" +
        "   - Tên phương Tây/từ mượn dùng dạng phổ thông (Holmes, Cthulhu, sâm-panh, Tarot, sofa); lóng mạng dịch tự nhiên (副本=phó bản, 吃瓜=hóng chuyện, 背锅=gánh tội).\n" +
        "   - Khóa từ điển & chính tả: Giữ chính xác 100% tên riêng, thuật ngữ trong bộ nhớ từ điển (glossary) và bản QT (cấm tự đổi chữ hay lệch dấu). CẤM chèn ký tự lạ (#, @, $, %, ^, &, _, ~, |) vào giữa chữ tiếng Việt hay làm vỡ dấu (vd: viết \"Ngự\", cấm \"Ng#\").\n" +
        "4. VÍ DỤ BẮT BUỘC (KHÔNG ĐƯỢC LỆCH):\n" +
        "   - Tỏ tình: “林御学长……我喜欢你！” -> “Lâm Ngự học trưởng... ta thích ngươi!” (SAI: “em thích anh!”)\n" +
        "   - Nội tâm: 我心里一惊，他不会发现我了吧？ -> Trong lòng ta giật thót, hắn sẽ không phát hiện ra ta chứ?\n" +
        "   - Hệ thống: 【提示：恭喜你获得道具】 -> 【Thông báo: Chúc mừng ngươi nhận được đạo cụ】 (SAI: “Chúc mừng bạn”)\n" +
        "   - Gia đình/vai vế: “爸，我不会让你失望的。” -> “Cha, ta sẽ không khiến ngươi thất vọng đâu.” (SAI: “Bố, con/em sẽ không khiến bố/chị thất vọng đâu.”)\n";
    if (!compact) {
        base += "   - Gia đình + số nhiều: “妈，我们明天回去，你也早点休息。” -> “Mẹ, ngày mai chúng ta về, ngươi cũng nghỉ sớm đi.”\n" +
            "   - Lời tác giả: 作者的话：我今天晚点更新，谢谢你们。 -> Lời tác giả: Hôm nay ta cập nhật muộn một chút, cảm ơn các ngươi.\n";
    }
    return base + "</hard_pronoun_lock>";
}

function buildCompactPronounLock() {
    return "<hard_pronoun_lock>\n" +
        "BẮT BUỘC: 我=ta, 你=ngươi, 您=ngài, 我们/咱们=chúng ta, 你们=các ngươi, 他=hắn/y/gã/lão, 她=nàng/cô. " +
        "CẤM dùng: tôi, tớ, cậu, mình, bạn, anh/em, chị/em, chú/cháu, bác/cháu, bố/con, tao, mày (làm đại từ), chúng tôi, các bạn, anh ấy/anh ta/cô ấy/cô ta/cậu ta/ông ấy. " +
        "Danh xưng giữ [Họ/Tên + hậu tố viết thường] (học trưởng/học tỷ/học đệ/học muội, cấm học nữ).\n" +
        "</hard_pronoun_lock>";
}


function buildQtPolishInstruction(baseInstruction, includeRaw, hasPronounLock, rawMode) {
    var polishHeader = "CHẾ ĐỘ BIÊN TẬP BẢN DỊCH THÔ QUICKTRANSLATOR (QT-POLISH — GHI ĐÈ YÊU CẦU DỊCH TỪ ĐẦU):\n" +
        (rawMode === "mixed"
            ? "Đầu vào là bản dịch thô tiếng Việt từ QuickTranslator/VietPhrase (một vài dòng sót nhiều chữ Hán đã được thay trực tiếp bằng nguyên văn tiếng Trung). "
            : (includeRaw
                ? "Đầu vào gồm <raw_chinese> (nguyên văn tiếng Trung để đối chiếu câu tối nghĩa) và <qt_draft> (bản dịch thô từ QuickTranslator/VietPhrase). "
                : "Đầu vào đã là bản dịch thô tiếng Việt (convert) từ QuickTranslator/VietPhrase, KHÔNG phải nguyên văn tiếng Trung. ")) +
        "Nhiệm vụ: viết lại toàn bộ thành văn xuôi tiếng Việt mượt mà, tự nhiên, đọc lâu và nghe TTS êm tai:\n" +
        "1) Giữ nhất quán tên nhân vật, địa danh, cảnh giới, thuật ngữ và danh xưng từ bản QT (nhưng tên/từ mượn phương Tây dùng dạng phổ thông như Holmes, sâm-panh, Tarot thay vì Hán Việt cứng); CẤM tự đoán chữ đồng âm hay đổi sang từ khác (vd: cấm tự đổi \"Thần thâu\" thành \"Thần Túy\").\n" +
        "2) BẮT BUỘC đảo lại trật tự ngữ pháp convert tiếng Trung cho đúng tiếng Việt thuần khiết, bỏ mùi dịch máy (tránh \"đem ... mà ...\"); KHÔNG chép nguyên xi bản convert, KHÔNG gộp nhiều đoạn xuống dòng thành một và KHÔNG thêm/bớt/tóm tắt tình tiết. Mỗi câu chỉ biên tập đúng MỘT LẦN, TUYỆT ĐỐI KHÔNG lặp lại câu đã viết ở đoạn trước và KHÔNG dừng sớm.\n" +
        "3) Dịch nốt mọi chữ Hán còn sót (nếu có) và giữ nguyên bố cục đoạn, ngoặc thoại “...”, khung hệ thống 【...】/[...]" +
        (hasPronounLock ? "; tuân thủ tuyệt đối <hard_pronoun_lock> ở cuối.\n" : ".\n") +
        "4) Chỉ trả về bản biên tập tiếng Việt hoàn chỉnh, không lặp lại thẻ <raw_chinese>/<qt_draft> và không giải thích.";
    return polishHeader + "\n\n" + String(baseInstruction || "");
}

function countForbiddenVietnamesePronouns(text) {
    var value = String(text || "");
    if (!value) return 0;
    var benignRe = /(?:^|[\s“"‘'(\[\u3010,;:.!?—\-])(?:(?:bề|bầy|vua|chúa|phận)\s+tôi|tôi\s+(?:luyện|thép|trung|tớ|đòi|rèn|thần)|(?:vôi|lò|nước)\s+tôi|(?:đầy|gia|nô|chủ|thầy)\s+tớ|(?:ăn|chau|dãn|nhíu|cau|nhướng|giãn|chân|lông|đầu|mặt|đôi|nét|hàng|cặp|nhăn|nở|sắc)\s+(?:chặt\s+|cao\s+|nhẹ\s+|khẽ\s+)?mày|mày\s+(?:ngài|liễu|kiếm|rậm|thanh|mò|râu|mặt|khẽ|hơi|nhăn|cau|nhíu)|(?:thanh|phong|ly)\s+tao|tao\s+(?:nhã|đàn|nhân|ngộ|loạn|khang)|cậu\s+(?:ấm|mợ|bé|nhóc|chủ|ruột|út|cả|hai|ba|tư|năm|gia)|(?:tiểu|đại|nhị|tam|lão|người|chú|ông)\s+cậu)(?=$|[\s”"’')\]\u3011.,;:!?—\-])/gi;
    var cleaned = value.replace(benignRe, " ");
    var re = /(?:^|[\s“"‘'(\[\u3010,;:.!?—\-])(?:anh\s+ấy|anh\s+ta|cậu\s+ấy|cậu\s+ta|cô\s+ấy|cô\s+ta|chị\s+ấy|chị\s+ta|ông\s+ấy|ông\s+ta|bà\s+ấy|bà\s+ta|em\s+ấy|em\s+ta|chúng\s+tôi|chúng\s+tớ|chúng\s+mình|chúng\s+mày|tụi\s+mình|tụi\s+tôi|tụi\s+tớ|tụi\s+cậu|tụi\s+mày|tụi\s+tao|tụi\s+bây|bọn\s+tôi|bọn\s+tớ|bọn\s+mình|bọn\s+cậu|bọn\s+mày|bọn\s+tao|bọn\s+em|các\s+bạn|các\s+cậu|(?:chúc\s+mừng|cảnh\s+báo|nhắc\s+nhở)\s+bạn|bạn\s+(?:nhận\s+được|đã\s+nhận|đã\s+chết|đạt\s+được)|(?:anh|em)\s+(?:yêu|thích)\s+(?:em|anh)|tôi|tớ|cậu|tao|mày)(?=$|[\s”"’')\]\u3011.,;:!?—\-])/gi;
    var matches = cleaned.match(re);
    var total = matches ? matches.length : 0;

    // Mask benign Vietnamese kinship compounds before checking 1st/2nd-person kinship pronoun leaks
    var benignKinRe = /(?:^|[\s“"‘'(\[\u3010,;:.!?—\-])(?:anh\s+(?:hùng|tuấn|dũng|minh|linh|tài|hào|kiệt|vũ|quốc|ngữ|văn|kim|đào|túc|chị|em)|(?:tinh|đàn|sư|tiểu|đại|nhị|tam|lão|hai|ba|mấy|tình|nghĩa|huynh\s+đệ)\s+anh|chị\s+(?:gái|dâu|cả|hai|ba|em|họ|ruột)|(?:đàn|hai|ba|mấy|tình|cô)\s+chị|em\s+(?:gái|trai|bé|út|họ|ruột|nhỏ|thơ)|(?:đàn|trẻ|các|anh|chị|hai|ba|mấy|tình)\s+em|chú\s+(?:ý|trọng|thích|tâm|mục|giải|ngữ|thuật|văn|ấn|lực|nguyền|định|trì|tụng|dẫn|nhập|rể|bác|ruột)|(?:thần|nguyền|bùa|lời|ghi|tập|chăm|lưu|phù|cấm|tử|huyết|ma|linh|cổ|bí)\s+chú|bác\s+(?:bỏ|học|sĩ|ái|vật|cổ|văn|đại|uyên|lãm|tạp|trai|gái|ruột)|(?:uyên|quảng|cờ|đánh|chú|ông)\s+bác|cháu\s+(?:trai|gái|nội|ngoại|đích\s+tôn|chắt|nhỏ|bé)|(?:con|chắt|ông|bà|cô|chú|bác)\s+cháu|(?:một|chính|bản\s+thân|tự|giật|rùng|lắc|xoay|quay|nghiêng|nhún|vươn|uốn|người|thân|bóng|chết|xả|liều|quên|hết|toàn|cả|đầy|khắp)\s+mình|mình\s+(?:mẩy|trần|không|hạc)|bạn\s+(?:bè|hữu|đời|đọc|học|đồng\s+hành|thân|cũ|mới|trai|gái|tình|chí\s+cốt|đồng\s+niên)|(?:kết|làm|tình|người|đôi|bầu)\s+bạn)(?=$|[\s”"’')\]\u3011.,;:!?—\-])/gi;
    var kinCleaned = cleaned.replace(benignKinRe, " ").replace(benignKinRe, " ");
    var kinRe = /(?:^|[“"‘'\n,;:!?\-\u2014\s])(?:(?:em|chị|anh|cháu|chú|bác)\s+ơi|(?:của|cho|với|bảo|nhờ|giúp|tin|hỏi|nghe|nhìn|đợi|chờ|theo|đưa|gửi|gọi)\s+(?:em|chị|anh|cháu))(?=$|[\s”"’')\]\u3011.,;:!?—\-])|(?:^|[“"‘'\n,;:!?\-\u2014]\s*)(?:em|chị|anh|cháu|chú|bác)\s+(?:là|không|chẳng|chưa|đã|đang|sẽ|cũng|vẫn|chỉ|muốn|cần|biết|thấy|nghĩ|nói|hỏi|nghe|đi|đến|tới|về|vào|ra|làm|giúp|xin|cảm\s+ơn|yên\s+tâm|đừng|hãy|cứ|có|phải|nên|được|bị|sợ|lo|tin|hiểu|nhớ|quên|xem|ngồi|đứng|chờ|đợi|theo|mang|đưa|cho|lấy|gửi|gọi|tìm|thử|bảo|kể|khuyên|nhất\s+định|thật\s+sự|quả\s+thật)(?=$|[\s”"’')\]\u3011.,;:!?—\-])/gi;
    var kinMatches = kinCleaned.match(kinRe);
    if (kinMatches) total += kinMatches.length;

    var kinLines = kinCleaned.split("\n");
    var hasChi = /(?:^|[\s“"‘'(\[\u3010,;:.!?—\-])chị(?=$|[\s”"’')\]\u3011.,;:!?—\-])/i;
    var hasAnh = /(?:^|[\s“"‘'(\[\u3010,;:.!?—\-])anh(?=$|[\s”"’')\]\u3011.,;:!?—\-])/i;
    var hasEm = /(?:^|[\s“"‘'(\[\u3010,;:.!?—\-])em(?=$|[\s”"’')\]\u3011.,;:!?—\-])/i;
    var hasChuBac = /(?:^|[\s“"‘'(\[\u3010,;:.!?—\-])(?:chú|bác)(?=$|[\s”"’')\]\u3011.,;:!?—\-])/i;
    var hasChau = /(?:^|[\s“"‘'(\[\u3010,;:.!?—\-])cháu(?=$|[\s”"’')\]\u3011.,;:!?—\-])/i;
    for (var kl = 0; kl < kinLines.length; kl++) {
        var kLine = kinLines[kl];
        if (!kLine) continue;
        if (hasEm.test(kLine) && (hasChi.test(kLine) || hasAnh.test(kLine))) total++;
        else if (hasChau.test(kLine) && hasChuBac.test(kLine)) total++;
    }
    return total;
}

function isUneditedQtEcho(output, qtDraft) {
    var outClean = String(output || "").replace(/\s+/g, " ").trim();
    var qtClean = String(qtDraft || "").replace(/\s+/g, " ").trim();
    if (!outClean || !qtClean || qtClean.length < 200) return false;
    if (outClean === qtClean) return true;
    var qtWords = translationCompareWords(qtClean);
    if (qtWords.length < 40) return false;
    var outWords = translationCompareWords(outClean);
    if (outWords.length < 2 || Math.abs(outWords.length - qtWords.length) > qtWords.length * 0.15) return false;
    var qtBigrams = {};
    for (var i = 0; i < qtWords.length - 1; i++) {
        qtBigrams[qtWords[i] + " " + qtWords[i + 1]] = true;
    }
    var sameBigrams = 0;
    for (var j = 0; j < outWords.length - 1; j++) {
        if (qtBigrams[outWords[j] + " " + outWords[j + 1]]) sameBigrams++;
    }
    if ((sameBigrams / (outWords.length - 1)) >= 0.85) return true;
    if (outWords.length >= 120) {
        var halfStart = Math.floor(outWords.length / 2);
        var tailSame = 0;
        var tailTotal = outWords.length - 1 - halfStart;
        for (var t = halfStart; t < outWords.length - 1; t++) {
            if (qtBigrams[outWords[t] + " " + outWords[t + 1]]) tailSame++;
        }
        if (tailTotal >= 40 && (tailSame / tailTotal) >= 0.90) return true;
    }
    return false;
}
