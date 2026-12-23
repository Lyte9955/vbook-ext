var LLM_NAME = "Gemini + DeepSeek";
var LLM_BASE_URL = "https://generativelanguage.googleapis.com/v1beta";
var LLM_DEFAULT_MODEL = "gemini-3.5-flash-lite";
var LLM_ANALYSIS_MODEL = "gemini-3.5-flash-lite";
var LLM_SUPPORTS_TEMPERATURE = true;
var LLM_TEMPERATURE_NOTE = "; Gemini 3.x/4/Helium khi bật suy luận sẽ tự tối ưu";

var DS_DEFAULT_ENDPOINT = "https://api.gitapihub.com/v1/chat/completions";
var DS_DEFAULT_MODEL = "deepseek-flash";
var DS_AUTH_STATUSES = { 401: true, 402: true, 403: true };
var DS_ROTATE_STATUSES = { 429: true, 500: true, 502: true, 503: true, 504: true, 520: true, 521: true, 522: true, 523: true, 524: true, 525: true, 526: true };
var DS_COOLDOWN_AUTH_MS = 6 * 3600000;

var LLM_STATE_KEY = "gemini_ft_state_v2";
var LLM_ERROR_LOG_KEY = "gemini_recent_errors_v1";
var LLM_MAX_ERROR_LOG = 15;
var LLM_CONTEXT_BRIDGE_PREFIX = "gemini_ctx_bridge_v1_";
var LLM_STORY_STATE_PREFIX = "gemini_story_state_v1_";
var LLM_MAX_CHAPTER_PREFIX = "gemini_max_ch_v1_";
var LLM_RELATIONSHIP_TABLE = "relationship_graph";
var LLM_MAX_REL_ROWS = 300;
var LLM_MAX_REL_PROMPT_CHARS = 650;
var LLM_DS_SYNC_COUNT_PREFIX = "gemini_ds_sync_cnt_v1_";
var LLM_CTX_TICK_PREFIX = "gemini_ctx_tick_v1_";
var LLM_QT_PENDING_PREFIX = "gemini_qt_pending_v1_";
var LLM_QT_SYNC_LOG_PREFIX = "gemini_qt_synced_log_v1_";
var LLM_DAILY_USAGE_KEY = "gemini_daily_usage_v1";
var LLM_BOOK_LRU_KEY = "gemini_book_lru_v1";
var LLM_MAX_TRACKED_BOOKS = 40;
var LLM_STREAK_TTL_MS = 15 * 60000;
var LLM_CONTEXT_BRIDGE_MAX_CHARS = 450;
var LLM_STORY_STATE_MAX_CHARS = 900;

var LLM_COOLDOWN_RPM_MS = 62000;
var LLM_COOLDOWN_AUTH_MS = 86400000;
var LLM_COOLDOWN_SERVER_MS = 15000;
var LLM_COOLDOWN_MODEL_DEAD_MS = 3600000;
var LLM_COOLDOWN_MODEL_OVERLOAD_MS = 120000;
var LLM_COOLDOWN_LITE_OVERLOAD_MS = 90000;
var LLM_COOLDOWN_MODEL_503_MS = 120000;
var LLM_MAX_NETWORK_RETRIES = 2;
var LLM_MAX_TOTAL_NETWORK_RETRIES = 4;
var LLM_MAX_SERVER_RETRIES = 2;
var LLM_MAX_TOTAL_SERVER_RETRIES = 4;
var LLM_MAX_ATTEMPTS_PER_MODEL = 6;
var LLM_MAX_TOTAL_ATTEMPTS = 10;
var LLM_MAX_WALL_MS = 95000;            // Trần cứng 95s để model chính 36s vẫn còn >=14s trượt sang model dự phòng

var LLM_SAFETY_SETTINGS = [
    { category: "HARM_CATEGORY_HARASSMENT", threshold: "BLOCK_NONE" },
    { category: "HARM_CATEGORY_HATE_SPEECH", threshold: "BLOCK_NONE" },
    { category: "HARM_CATEGORY_SEXUALLY_EXPLICIT", threshold: "BLOCK_NONE" },
    { category: "HARM_CATEGORY_DANGEROUS_CONTENT", threshold: "BLOCK_NONE" }
];

var LLM_MODEL_INFO = {
    "gemini-3.8-flash": {
        apiModel: "gemini-3.8-flash",
        thinkingMode: "level",
        thinkingLevel: "LOW",
        minThinkingLevel: "LOW",
        safeRpm: 4,
        minIntervalMs: 13000,
        cascade: ["gemini-3.6-flash", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite"]
    },
    "gemini-3.6-flash": {
        apiModel: "gemini-3.6-flash",
        thinkingMode: "level",
        thinkingLevel: "LOW",
        minThinkingLevel: "LOW",
        safeRpm: 4,
        minIntervalMs: 13000,
        cascade: ["gemini-3.8-flash", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite"]
    },
    "gemini-3.5-flash-lite": {
        apiModel: "gemini-3.5-flash-lite",
        thinkingMode: "level",
        thinkingLevel: "MINIMAL",
        minThinkingLevel: "MINIMAL",
        safeRpm: 12,
        minIntervalMs: 4500,
        cascade: ["gemini-3.1-flash-lite", "gemini-3.8-flash", "gemini-3.6-flash"]
    },
    "gemini-3.1-flash-lite": {
        apiModel: "gemini-3.1-flash-lite",
        thinkingMode: "level",
        thinkingLevel: "MINIMAL",
        minThinkingLevel: "MINIMAL",
        safeRpm: 12,
        minIntervalMs: 4500,
        cascade: ["gemini-3.5-flash-lite", "gemini-3.8-flash", "gemini-3.6-flash"]
    },
    "gemini-4-hydrogen": {
        apiModel: "gemini-4-hydrogen",
        thinkingMode: "level",
        thinkingLevel: "LOW",
        minThinkingLevel: "LOW",
        safeRpm: 4,
        minIntervalMs: 13000,
        cascade: ["gemini-3.8-flash", "gemini-3.6-flash", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite"]
    },
    "gemini-helium": {
        apiModel: "gemini-helium",
        thinkingMode: "level",
        thinkingLevel: "LOW",
        minThinkingLevel: "MINIMAL",
        safeRpm: 4,
        minIntervalMs: 13000,
        cascade: ["gemini-4-hydrogen", "gemini-3.8-flash", "gemini-3.6-flash", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite"]
    },
    "gemini-2.5-flash-lite": {
        apiModel: "gemini-2.5-flash-lite",
        thinkingMode: "budget",
        thinkingBudget: 0,
        safeRpm: 8,
        minIntervalMs: 6500,
        cascade: ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite"]
    }
};

function llmReadConfig(key, fallback) {
    try {
        var configKey = typeof translationConfigKey === "function" ? translationConfigKey(key) : key;
        var value = localConfig.getItem(configKey);
        if (value === null || value === undefined) return fallback;
        var text = String(value).trim();
        return text || fallback;
    } catch (e) {
        return fallback;
    }
}

function llmReadBoolConfig(key, fallback) {
    return llmReadConfig(key, fallback ? "true" : "false") === "true";
}

function llmAddGeminiConfig(config) {
    config[translationConfigKey("sequential_key_order")] = {
        title: "1.2. Gọi key tuần tự từ trên xuống dưới",
        subtitle: "BẬT (Mặc định): gọi lần lượt từng key #1 → #2 → #3 → ... theo đúng thứ tự danh sách (tự lướt qua key lỗi/cooldown). TẮT: bám 1 key cố định (Sticky)",
        "default": "true",
        mode: "toggle"
    };
    config[translationConfigKey("free_tier_model_cascade")] = {
        title: "1.3. Tự chuyển model Gemini Free Tier",
        subtitle: "Hết RPD ở model hiện tại sẽ tự trượt sang model khác có hạn mức độc lập (Helium → 4 Hydrogen → 3.8 Flash → 3.6 Flash → Flash-Lite)",
        "default": "true",
        mode: "toggle"
    };
    config[translationConfigKey("main_thinking_level")] = {
        title: "1.3b. Mức suy luận (Thinking) cho dịch chính",
        subtitle: "balanced (Mặc định): Helium dùng MINIMAL, Hydrogen/3.8/3.6 dùng LOW (mức thấp nhất được hỗ trợ), Flash-Lite nâng lên LOW tăng độ mượt; auto: mặc định cũ; minimal/low/medium: ép mức chung (tự nâng nếu model không hỗ trợ MINIMAL). Lệnh phụ luôn giữ MINIMAL",
        "default": "balanced",
        mode: "select",
        values: ["balanced", "auto", "minimal", "low", "medium"]
    };
    config[translationConfigKey("use_smart_aux_models")] = {
        title: "1.3c. Dùng model xịn làm phụ trợ (Smart Aux Pool)",
        subtitle: "BẬT (Mặc định): khi dịch chính bằng Flash-Lite, tự tận dụng bể miễn phí của Helium → 3.8 Flash → 3.6 Flash → 4 Hydrogen để học Sơ đồ Quan hệ, tên riêng, vá đại từ/Hán tự và cứu hộ miễn phí chương khó. TẮT: mọi lệnh phụ chạy bằng Flash-Lite",
        "default": "true",
        mode: "toggle"
    };
    config[translationConfigKey("free_tier_eco_mode")] = {
        title: "1.4. Chế độ Tiết kiệm Free Tier (Eco Mode)",
        subtitle: "Giảm lượt gọi phụ: ưu tiên vá nhanh chữ Hán sót bằng QT offline (0 token) trước, chỉ gọi AI khi QT không dịch được",
        "default": "true",
        mode: "toggle"
    };
    config[translationConfigKey("custom_model")] = {
        title: "1.5. Model Gemini tùy chỉnh (tùy chọn)",
        subtitle: "Để trống để dùng model đã chọn ở danh sách Model; nhập model ID bất kỳ nếu muốn ghi đè",
        "default": "",
        mode: "input",
        format: "text"
    };
    config[translationConfigKey("api_base_url")] = {
        title: "1.6. Gemini API Base URL",
        subtitle: "Mặc định: https://generativelanguage.googleapis.com/v1beta",
        "default": LLM_BASE_URL,
        mode: "input",
        format: "text"
    };
}

function llmAddDeepSeekConfig(config) {
    config[translationConfigKey("enable_deepseek")] = {
        title: "2.0. Bật sử dụng DeepSeek (Công tắc tổng)",
        subtitle: "BẬT: cho phép gọi DeepSeek (mặc định chỉ cứu hộ khi Gemini lỗi/chặn; bật thêm 2.2 nếu muốn DeepSeek nhớ ngữ cảnh). TẮT: chạy thuần Gemini",
        "default": "true",
        mode: "toggle"
    };
    var migratedDsKeys = llmReadDeepSeekKeys().join("\n");
    config[translationConfigKey("deepseek_api_key_lines")] = {
        title: "2.1. DeepSeek API keys (Gitapihub)",
        subtitle: "Mỗi dòng 1 API key, chỉ dán thuần API key; tự tạm ngắt 6 giờ nếu hết số dư (HTTP 402)",
        "default": migratedDsKeys,
        mode: "input",
        format: "text"
    };
    config[translationConfigKey("deepseek_context_engine")] = {
        title: "2.2. DeepSeek nhớ mạch truyện & học tên riêng",
        subtitle: "TẮT (Mặc định — tiết kiệm ~95% token DeepSeek): dùng Gemini Flash-Lite cập nhật mạch truyện miễn phí, dành DeepSeek chuyên cứu hộ. BẬT: dùng DeepSeek cập nhật mạch truyện (tự chuyển về Gemini nếu lỗi)",
        "default": "false",
        mode: "toggle"
    };
    config[translationConfigKey("context_sync_interval")] = {
        title: "2.2b. Chu kỳ cập nhật mạch truyện (số chương)",
        subtitle: "Mặc định 2 (giảm ~50% request phụ); nhập 1 để cập nhật sau mỗi chương. Cầu nối cuối chương vẫn lưu sau mọi chương",
        "default": "2",
        mode: "input",
        format: "number"
    };
    config[translationConfigKey("deepseek_memory_interval")] = {
        title: "2.3. Chu kỳ học tên riêng mới (số chương)",
        subtitle: "Mặc định 4 (khớp 2.2b=2, chạy 50% số chương); nhập 0 nếu đã có file Names chuẩn và chỉ cần nhớ mạch truyện",
        "default": "4",
        mode: "input",
        format: "number"
    };
    config[translationConfigKey("deepseek_rescue_fallback")] = {
        title: "2.4. DeepSeek cứu hộ khi Gemini chặn/lỗi",
        subtitle: "Tự động dịch thay nếu Gemini dính bộ lọc cứng (PROHIBITED_CONTENT/SAFETY), cắt token hoặc timeout",
        "default": "true",
        mode: "toggle"
    };
    config[translationConfigKey("deepseek_model")] = {
        title: "2.5. Model DeepSeek mặc định (cứu hộ & ngữ cảnh)",
        subtitle: "Khuyên dùng deepseek-flash (nhanh và rẻ nhất)",
        "default": DS_DEFAULT_MODEL,
        mode: "input",
        format: "text"
    };
    config[translationConfigKey("deepseek_rescue_model")] = {
        title: "2.6. Model DeepSeek riêng cho cứu hộ (tùy chọn)",
        subtitle: "Để trống sẽ dùng chung mục 2.5; có thể nhập deepseek-v4-pro cho các chương bị Gemini chặn",
        "default": "",
        mode: "input",
        format: "text"
    };
    config[translationConfigKey("deepseek_endpoint")] = {
        title: "2.7. DeepSeek API Endpoint",
        subtitle: "Mặc định: https://api.gitapihub.com/v1/chat/completions (tự chuẩn hóa nếu chỉ dán tên miền)",
        "default": DS_DEFAULT_ENDPOINT,
        mode: "input",
        format: "text"
    };
}

function llmAddContextBridgeConfig(config) {
    config[translationConfigKey("use_context_bridge")] = {
        title: "3.3. Cầu nối ngữ cảnh giữa các chương",
        subtitle: "Gửi kèm tóm tắt mạch truyện + 2-3 đoạn cuối chương trước để giữ xưng hô và mạch văn liền lạc giữa các chương",
        "default": "true",
        mode: "toggle"
    };
}

function llmParseApiKeys(raw) {
    var text = String(raw || "").replace(/[\uFEFF\u200B-\u200D\u2060]/g, "").trim();
    if (!text) return [];
    var lines;
    if (text.charAt(0) === "[") {
        try {
            var parsed = JSON.parse(text);
            lines = Array.isArray(parsed) ? parsed : [text];
        } catch (e) {
            lines = text.split(/[\r\n]+/);
        }
    } else {
        lines = text.split(/[\r\n]+/);
    }
    var keys = [];
    for (var i = 0; i < lines.length; i++) {
        var line = String(lines[i] || "").replace(/[\uFEFF\u200B-\u200D\u2060\u0000-\u001F\u007F]/g, "").trim();
        if (!line || line.charAt(0) === "#" || line.indexOf("//") === 0) continue;
        line = line.replace(/\s+(?:#|\/\/).*$/, "").trim();
        line = line.replace(/^["']+/, "").replace(/["',;]+$/, "").trim();
        if (line && !/^https?:\/\//i.test(line)) {
            var sepIdx = line.indexOf(":");
            var eqIdx = line.indexOf("=");
            var splitIdx = (sepIdx > 0 && (eqIdx < 0 || sepIdx < eqIdx)) ? sepIdx : eqIdx;
            if (splitIdx > 0 && splitIdx < line.length - 1) {
                var rhs = line.substring(splitIdx + 1).replace(/^["'\s]+/, "").replace(/["',;\s]+$/, "");
                if (/^[A-Za-z0-9._\-]{12,}$/.test(rhs)) {
                    line = rhs;
                }
            }
        }
        if (line && keys.indexOf(line) === -1) keys.push(line);
    }
    return keys;
}

function llmReadPersistedKeyRaw(baseKey) {
    try {
        var direct = localConfig.getItem(baseKey);
        if (direct !== null && direct !== undefined && String(direct).trim()) {
            return String(direct).trim();
        }
        var gen = typeof translationConfigGeneration === "function" ? translationConfigGeneration() : 0;
        for (var g = gen; g >= 1; g--) {
            var legacy = localConfig.getItem("g" + g + "_" + baseKey);
            if (legacy !== null && legacy !== undefined && String(legacy).trim()) {
                return String(legacy).trim();
            }
        }
    } catch (e) {}
    return "";
}

function llmReadGeminiKeys() {
    var rawNew = llmReadPersistedKeyRaw("api_key_lines");
    if (rawNew) return llmParseApiKeys(rawNew);
    return llmParseApiKeys(llmReadPersistedKeyRaw("api_key"));
}

function llmReadDeepSeekKeys() {
    var rawNew = llmReadPersistedKeyRaw("deepseek_api_key_lines");
    if (rawNew) return llmParseApiKeys(rawNew);
    return llmParseApiKeys(llmReadPersistedKeyRaw("deepseek_api_key"));
}

function llmHasDeepSeek() {
    if (!llmReadBoolConfig("enable_deepseek", true)) return false;
    var dsKeys = llmReadDeepSeekKeys();
    if (dsKeys.length === 0) return false;
    var now = new Date().getTime();
    var state = llmLoadState(now);
    if (!state.dsAuthDead) return true;
    for (var i = 0; i < dsKeys.length; i++) {
        var fp = llmKeyFingerprint(dsKeys[i]);
        if (!state.dsAuthDead[fp] || Number(state.dsAuthDead[fp]) <= now) {
            return true;
        }
    }
    return false;
}

function llmNormalizeModel(model) {
    var selected = String(model || "").trim();
    return LLM_MODEL_INFO[selected] ? selected : LLM_DEFAULT_MODEL;
}

function llmBuildEndpoint(apiModel) {
    var base = llmReadConfig("api_base_url", LLM_BASE_URL).replace(/\/+$/, "");
    var cleanModel = String(apiModel || LLM_DEFAULT_MODEL).trim().replace(/^models\//, "");
    return base + "/models/" + encodeURIComponent(cleanModel) + ":generateContent";
}

function llmClampThinkingLevel(level, minLevel) {
    var req = String(level || "").toUpperCase();
    var minL = String(minLevel || "").toUpperCase();
    if (!req || !minL) return req || minL;
    var rank = { MINIMAL: 0, LOW: 1, MEDIUM: 2, HIGH: 3 };
    if (rank[req] !== undefined && rank[minL] !== undefined && rank[req] < rank[minL]) {
        return minL;
    }
    return req;
}

function llmResolveThinkingConfig(apiModel, info, options) {
    if (!info) return null;
    options = options || {};
    if (options.isAux || options.thinkingLevel) {
        if (info.thinkingMode === "budget") {
            return { thinkingBudget: info.thinkingBudget };
        }
        if (info.thinkingMode === "level") {
            var auxLevel = llmClampThinkingLevel(options.thinkingLevel || "MINIMAL", info.minThinkingLevel);
            return { thinkingLevel: auxLevel };
        }
        return null;
    }

    var mode = String(llmReadConfig("main_thinking_level", "balanced") || "balanced").trim().toLowerCase();
    var effLevel = "";
    if (mode === "minimal" || mode === "low" || mode === "medium" || mode === "high") {
        effLevel = mode.toUpperCase();
    } else if (mode === "balanced") {
        var isLite = String(apiModel || "").indexOf("flash-lite") >= 0;
        effLevel = isLite ? "LOW" : (info.minThinkingLevel || "LOW");
    } else {
        effLevel = info.thinkingLevel || "";
    }

    if (info.thinkingMode === "level") {
        effLevel = llmClampThinkingLevel(effLevel, info.minThinkingLevel);
        return effLevel ? { thinkingLevel: effLevel } : null;
    }
    if (info.thinkingMode === "budget") {
        if (mode === "auto") {
            return { thinkingBudget: info.thinkingBudget };
        }
        var budget = info.thinkingBudget;
        if (effLevel === "MINIMAL") budget = 0;
        else if (effLevel === "LOW") budget = 512;
        else if (effLevel === "MEDIUM") budget = 1024;
        else if (effLevel === "HIGH") budget = 2048;
        return { thinkingBudget: budget };
    }
    return null;
}

function llmCreatePayloadForModel(apiModel, presetInfo, isCustom, systemPrompt, userText, options) {
    options = options || {};
    var generationConfig = {
        maxOutputTokens: options.maxTokens || 8192
    };
    var info = presetInfo || LLM_MODEL_INFO[apiModel] || null;
    var thinkingCfg = null;
    if (!isCustom && info) {
        thinkingCfg = llmResolveThinkingConfig(apiModel, info, options);
        if (thinkingCfg) {
            generationConfig.thinkingConfig = thinkingCfg;
        }
    }

    var hasActiveThinking = Boolean(
        thinkingCfg && (
            (thinkingCfg.thinkingLevel && String(thinkingCfg.thinkingLevel).toUpperCase() !== "MINIMAL") ||
            (thinkingCfg.thinkingBudget !== undefined && Number(thinkingCfg.thinkingBudget) > 0)
        )
    );
    var omitTemp = /^gemini-(?:4|3\.[6-9]|helium)/i.test(String(apiModel || "")) ||
        (/^gemini-3\./i.test(String(apiModel || "")) && hasActiveThinking);
    if (!omitTemp && options.temperature !== undefined && !isNaN(options.temperature)) {
        generationConfig.temperature = options.temperature;
    }
    if (options.json) {
        generationConfig.responseMimeType = "application/json";
    }

    var payload = {
        contents: [
            {
                role: "user",
                parts: [{ text: String(userText || "") }]
            }
        ],
        generationConfig: generationConfig,
        safetySettings: LLM_SAFETY_SETTINGS
    };

    if (systemPrompt) {
        payload.systemInstruction = {
            parts: [{ text: String(systemPrompt) }]
        };
    }
    return payload;
}

// options: { temperature, maxTokens, json, bookId }
function llmBuildBody(model, systemPrompt, userText, options) {
    options = options || {};
    var normalized = llmNormalizeModel(model);
    var info = LLM_MODEL_INFO[normalized];
    var isDefaultBase = llmReadConfig("api_base_url", LLM_BASE_URL).replace(/\/+$/, "") === LLM_BASE_URL;
    var customModel = (options.isAux && isDefaultBase) ? "" : llmReadConfig("custom_model", "");
    var apiModel = customModel || info.apiModel;

    return {
        _model: apiModel,
        _presetId: customModel ? "" : normalized,
        _isCustom: Boolean(customModel),
        _bookId: options.bookId ? String(options.bookId) : "",
        _systemPrompt: systemPrompt,
        _userText: userText,
        _options: options,
        payload: llmCreatePayloadForModel(apiModel, info, Boolean(customModel), systemPrompt, userText, options)
    };
}

function llmCountReadyKeysForModel(apiKeys, apiModel, state, now) {
    var ready = 0;
    for (var i = 0; i < apiKeys.length; i++) {
        var fp = llmKeyFingerprint(apiKeys[i]);
        if (state.authDead && Number(state.authDead[fp] || 0) > now) continue;
        var bKey = llmBucketKey(fp, apiModel);
        var b = state.buckets ? state.buckets[bKey] : null;
        if (b && Number(b.coolUntil || 0) > now) continue;
        ready++;
    }
    return ready;
}

var LLM_SMART_AUX_POOL = ["gemini-helium", "gemini-3.8-flash", "gemini-3.6-flash", "gemini-4-hydrogen", "gemini-3.1-flash-lite", "gemini-3.5-flash-lite"];
var LLM_UPGRADE_HEAVY_POOL = ["gemini-helium", "gemini-3.8-flash", "gemini-3.6-flash", "gemini-4-hydrogen"];

function llmPickAnalysisModel(primaryModel, apiKeys, auxTier) {
    var norm = llmNormalizeModel(primaryModel);
    var tier = String(auxTier || "lite");
    if (tier === "smart" && llmReadBoolConfig("use_smart_aux_models", true)) {
        var smartCandidates = [];
        var primaryIsHeavy = norm.indexOf("flash-lite") < 0;
        for (var si = 0; si < LLM_SMART_AUX_POOL.length; si++) {
            var sm = LLM_SMART_AUX_POOL[si];
            if (primaryIsHeavy && sm === norm) continue;
            smartCandidates.push(sm);
        }
        if (smartCandidates.length === 0) smartCandidates = LLM_SMART_AUX_POOL.slice(0);
        if (Array.isArray(apiKeys) && apiKeys.length > 0) {
            try {
                var nowS = new Date().getTime();
                var stS = llmLoadState(nowS);
                for (var sc = 0; sc < smartCandidates.length; sc++) {
                    var cm = smartCandidates[sc];
                    var cmDead = stS.modelDead && Number(stS.modelDead[cm] || 0) > nowS;
                    var cmOver = stS.modelOverload && stS.modelOverload[cm] && Number(stS.modelOverload[cm].until || 0) > nowS;
                    var cmReady = llmCountReadyKeysForModel(apiKeys, cm, stS, nowS);
                    if (!cmDead && !cmOver && cmReady > 0) return cm;
                }
            } catch (eS) {}
        }
        return smartCandidates[0];
    }

    var preferred = (norm === "gemini-3.5-flash-lite") ? "gemini-3.1-flash-lite" : LLM_ANALYSIS_MODEL;
    var alt = (preferred === "gemini-3.1-flash-lite") ? "gemini-3.5-flash-lite" : "gemini-3.1-flash-lite";
    if (Array.isArray(apiKeys) && apiKeys.length > 0) {
        try {
            var now = new Date().getTime();
            var st = llmLoadState(now);
            var prefDead = st.modelDead && Number(st.modelDead[preferred] || 0) > now;
            var altDead = st.modelDead && Number(st.modelDead[alt] || 0) > now;
            var prefOver = st.modelOverload && st.modelOverload[preferred] && Number(st.modelOverload[preferred].until || 0) > now;
            var altOver = st.modelOverload && st.modelOverload[alt] && Number(st.modelOverload[alt].until || 0) > now;
            var prefReady = llmCountReadyKeysForModel(apiKeys, preferred, st, now);
            var altReady = llmCountReadyKeysForModel(apiKeys, alt, st, now);
            if ((prefReady === 0 || prefOver || prefDead) && altReady > 0 && !altOver && !altDead) {
                return alt;
            }
        } catch (e) {}
    }
    return preferred;
}

function llmPickUpgradeRetryModel(primaryModel, apiKeys) {
    var norm = llmNormalizeModel(primaryModel);
    if (norm.indexOf("flash-lite") < 0 || !llmReadBoolConfig("use_smart_aux_models", true)) return "";
    if (!Array.isArray(apiKeys) || apiKeys.length === 0) return "";
    try {
        var now = new Date().getTime();
        var st = llmLoadState(now);
        for (var i = 0; i < LLM_UPGRADE_HEAVY_POOL.length; i++) {
            var hm = LLM_UPGRADE_HEAVY_POOL[i];
            var hDead = st.modelDead && Number(st.modelDead[hm] || 0) > now;
            var hOver = st.modelOverload && st.modelOverload[hm] && Number(st.modelOverload[hm].until || 0) > now;
            var hReady = llmCountReadyKeysForModel(apiKeys, hm, st, now);
            if (!hDead && !hOver && hReady > 0) return hm;
        }
    } catch (e) {}
    return "";
}

function llmSupportsThinkingDisable(endpoint, model) {
    var ep = String(endpoint || "").toLowerCase();
    var md = String(model || "").toLowerCase();
    if (ep.indexOf("api.openai.com") >= 0 || ep.indexOf("api.groq.com") >= 0 ||
        ep.indexOf("openrouter.ai") >= 0 || ep.indexOf("api.cerebras.ai") >= 0) {
        return false;
    }
    if (ep.indexOf("gitapihub") >= 0 || ep.indexOf("bigmodel") >= 0 || ep.indexOf("volces") >= 0) {
        return true;
    }
    if (md.indexOf("deepseek") >= 0 || md.indexOf("glm") >= 0 || md.indexOf("doubao") >= 0) {
        return true;
    }
    return false;
}

var _LLM_HTTP_SCOPE_POISONED = false;
var LLM_ISOLATED_FETCH_SCRIPT = [
    "function _vbookIsoFetch(raw) {",
    "  try {",
    "    var p = JSON.parse(String(raw));",
    "    var ok = false; var st = 0; var tx = ''; var ra = '';",
    "    if (typeof JSBridge !== 'undefined' && JSBridge && typeof JSBridge.execFunction === 'function') {",
    "      var h = JSBridge.execFunction(['Http_fetch', p.url, JSON.stringify(p.opts)]);",
    "      ok = Boolean(JSBridge.execFunction(['HttpResponse_ok', h]));",
    "      st = Number(JSBridge.execFunction(['HttpResponse_status', h]) || 0);",
    "      tx = String(JSBridge.execFunction(['HttpResponse_text', h, 'utf-8']) || '');",
    "      try { ra = String(JSBridge.execFunction(['HttpResponse_header', h, 'retry-after']) || ''); } catch (eH) {}",
    "    } else if (typeof fetch === 'function') {",
    "      var r = fetch(p.url, p.opts);",
    "      ok = Boolean(r && r.ok);",
    "      st = Number(r && r.status || 0);",
    "      tx = String(r && r.text ? (r.text() || '') : '');",
    "      try { if (r && typeof r.header === 'function') ra = String(r.header('retry-after') || ''); } catch (eH2) {}",
    "    }",
    "    return JSON.stringify({ ok: ok, status: st, text: tx, retryAfter: ra, err: '' });",
    "  } catch (e) {",
    "    return JSON.stringify({ ok: false, status: 0, text: '', retryAfter: '', err: String(e) });",
    "  }",
    "}"
].join("\n");

function llmCanUseIsolatedFetch() {
    return typeof Script !== "undefined" && Script && typeof Script.execute === "function";
}

function llmFetchTransport(url, opts, forceIsolated) {
    var reqAt = new Date().getTime();
    if ((forceIsolated || _LLM_HTTP_SCOPE_POISONED) && llmCanUseIsolatedFetch()) {
        var isoErrMsg = "";
        try {
            var isoRaw = Script.execute(
                LLM_ISOLATED_FETCH_SCRIPT,
                "_vbookIsoFetch",
                JSON.stringify({ url: String(url || ""), opts: opts })
            );
            var parsed = null;
            try { parsed = isoRaw ? JSON.parse(String(isoRaw)) : null; } catch (eIsoParse) {}
            if (parsed && !parsed.err) {
                var isoRespTime = new Date().getTime();
                var isoOk = Boolean(parsed.ok);
                var isoSt = Number(parsed.status || 0);
                var isoTx = String(parsed.text || "");
                var isoRa = String(parsed.retryAfter || "");
                var isoRespObj = {
                    ok: isoOk,
                    status: isoSt,
                    text: function () { return isoTx; },
                    headers: { "retry-after": isoRa }
                };
                return {
                    response: isoRespObj,
                    isOk: isoOk,
                    status: isoSt,
                    rawText: isoTx,
                    respTime: isoRespTime,
                    respSec: Math.round((isoRespTime - reqAt) / 1000),
                    error: "",
                    isolated: true
                };
            }
            isoErrMsg = (parsed && parsed.err) ? String(parsed.err) : "invalid isolated response";
        } catch (eIso) {
            isoErrMsg = String(eIso);
        }
        if (forceIsolated) {
            var isoFailTime = new Date().getTime();
            return {
                response: null,
                isOk: false,
                status: 0,
                rawText: "",
                respTime: isoFailTime,
                respSec: Math.round((isoFailTime - reqAt) / 1000),
                error: "Isolated fetch failed: " + isoErrMsg,
                isolated: true
            };
        }
        _LLM_HTTP_SCOPE_POISONED = false;
    }

    var response;
    try {
        response = fetch(url, opts);
    } catch (e) {
        _LLM_HTTP_SCOPE_POISONED = true;
        var errTime = new Date().getTime();
        return {
            response: null,
            isOk: false,
            status: 0,
            rawText: "",
            respTime: errTime,
            respSec: Math.round((errTime - reqAt) / 1000),
            error: String(e),
            isolated: false
        };
    }
    if (!response) {
        var emptyTime = new Date().getTime();
        return {
            response: null,
            isOk: false,
            status: 0,
            rawText: "",
            respTime: emptyTime,
            respSec: Math.round((emptyTime - reqAt) / 1000),
            error: "",
            isolated: false
        };
    }

    // Đọc response trước rồi mới đo thời gian vì fetch() của vBook là lazy (chỉ thực thi mạng khi đọc ok/status/text)
    var isOk = false;
    var status = 0;
    var rawText = "";
    try {
        isOk = Boolean(response.ok);
        status = Number(response.status || 0);
        rawText = String(response.text() || "");
    } catch (eRead) {}
    var respTime = new Date().getTime();
    if (!isOk && (status === 504 || status === 0) && !rawText) {
        _LLM_HTTP_SCOPE_POISONED = true;
    }
    return {
        response: response,
        isOk: isOk,
        status: status,
        rawText: rawText,
        respTime: respTime,
        respSec: Math.round((respTime - reqAt) / 1000),
        error: "",
        isolated: false
    };
}

// === DeepSeek (Gitapihub) Coordinator Engine ===
function llmDeepSeekRequest(systemPrompt, userText, options, timeout) {
    if (!llmReadBoolConfig("enable_deepseek", true)) {
        return { text: "", finishReason: "", error: "DeepSeek đang bị TẮT ở mục 2.0", keyIndex: -1 };
    }
    var dsKeys = llmReadDeepSeekKeys();
    if (dsKeys.length === 0) {
        return { text: "", finishReason: "", error: "Chưa cấu hình DeepSeek API key", keyIndex: -1 };
    }
    options = options || {};
    var endpoint = llmNormalizeDeepSeekEndpoint(llmReadConfig("deepseek_endpoint", DS_DEFAULT_ENDPOINT));
    var dsModel = (options && options.model) ? String(options.model).trim() : llmReadConfig("deepseek_model", DS_DEFAULT_MODEL);

    var body = {
        model: dsModel,
        messages: [
            { role: "system", content: String(systemPrompt || "") },
            { role: "user", content: String(userText || "") }
        ],
        max_tokens: Math.min(options.maxTokens || 2048, 8192),
        stream: false
    };
    if (options.temperature !== undefined && !isNaN(options.temperature)) {
        body.temperature = options.temperature;
    }
    if (options.json) {
        body.response_format = { type: "json_object" };
    }

    var defaultFastModel = llmReadConfig("deepseek_model", DS_DEFAULT_MODEL);
    var fallbackModel = (dsModel !== defaultFastModel) ? defaultFastModel : DS_DEFAULT_MODEL;
    var maxAttempts = Math.max(dsKeys.length, 2);
    var hasFallbackAttempt = maxAttempts > 1;
    var isShortSync = Boolean(timeout && timeout <= 30000);
    var dsStart = new Date().getTime();
    var callerRem = (options && options.deadlineMs) ? Math.max(0, Number(options.deadlineMs) - dsStart) : 0;
    var baseBudget = timeout || 45000;
    var dsBudget = (options && options.deadlineMs) ? Math.min(baseBudget, callerRem) : baseBudget;
    if (dsBudget < 8000) {
        return { text: "", finishReason: "", error: "DeepSeek: hết ngân sách thời gian của chương", keyIndex: -1 };
    }
    var dsState = llmLoadState(dsStart);
    var dsStartIdx = (dsState.dsCursor || 0) % dsKeys.length;
    var deadDsIdx = {};
    var lastError = "";
    var triedCalls = 0;
    var forceNoThinking = false;
    var usedThinkingRetry = false;
    for (var attempt = 0; attempt < maxAttempts; attempt++) {
        var attemptNow = new Date().getTime();
        var dsRem = dsBudget - (attemptNow - dsStart);
        if (triedCalls > 0 && dsRem < 8000) break;
        var i = (dsStartIdx + attempt) % dsKeys.length;
        if (deadDsIdx[i]) continue;
        var dsFp = llmKeyFingerprint(dsKeys[i]);
        if (dsState.dsAuthDead && Number(dsState.dsAuthDead[dsFp] || 0) > attemptNow) {
            deadDsIdx[i] = true;
            continue;
        }
        // Nếu lượt gọi thực tế đầu tiên dùng rescue model chậm bị 504/lỗi, lượt sau tự hạ về model nhanh (deepseek-flash)
        var activeModel = (triedCalls > 0 && dsModel !== fallbackModel) ? fallbackModel : dsModel;
        var isSlowPrimaryDs = (triedCalls === 0 && dsModel !== fallbackModel && hasFallbackAttempt && !isShortSync);
        var attemptCap = isSlowPrimaryDs
            ? (dsBudget >= 55000 ? Math.min(35000, dsBudget - 25000) : Math.min(timeout || 45000, 30000))
            : Math.max(timeout || 55000, dsRem);
        var reqTimeout = Math.min(attemptCap, dsRem);
        if (reqTimeout < 8000) break;

        body.model = activeModel;
        if (!forceNoThinking && llmSupportsThinkingDisable(endpoint, activeModel)) {
            body.thinking = { type: "disabled" };
        } else {
            delete body.thinking;
        }
        var payload = JSON.stringify(body);
        triedCalls++;
        dsState.dsCursor = (i + 1) % dsKeys.length;
        var dsFetchOpts = {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "Authorization": "Bearer " + dsKeys[i]
            },
            body: payload,
            timeout: reqTimeout
        };
        var tx = llmFetchTransport(endpoint, dsFetchOpts, false);
        if (!tx.isolated && !tx.error && !tx.isOk && (tx.status === 504 || tx.status === 0) && !tx.rawText && tx.respSec <= 1 && llmCanUseIsolatedFetch()) {
            tx = llmFetchTransport(endpoint, dsFetchOpts, true);
        }
        if (tx.error) {
            lastError = "DeepSeek [" + activeModel + "] (" + tx.respSec + "s): " + tx.error;
            if (dsKeys.length === 1 && dsModel === fallbackModel) break;
            continue;
        }
        if (!tx.response) {
            lastError = "DeepSeek [" + activeModel + "]: phản hồi rỗng từ fetch";
            continue;
        }

        var dsIsOk = tx.isOk;
        var dsStatus = tx.status;
        var rawText = tx.rawText;
        var dsRespTime = tx.respTime;
        var dsRespSec = tx.respSec;

        var data = null;
        try { data = rawText ? JSON.parse(rawText) : null; } catch (eParse) {}

        if (!dsIsOk) {
            llmRecordDailyUsage("deepseek", false, dsRespTime);
            var msg = (data && data.error && data.error.message)
                ? String(data.error.message)
                : (data && data.message ? String(data.message) : "");
            if (!msg && rawText) {
                var rawSnippet = String(rawText).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
                if (rawSnippet) msg = rawSnippet.substring(0, 120);
            }
            lastError = "DeepSeek [" + activeModel + "] HTTP " + dsStatus + " (" + dsRespSec + "s)" + (msg ? ": " + msg : "");
            if (dsStatus === 400 && !forceNoThinking && body.thinking) {
                var low400 = (msg + " " + rawText).toLowerCase();
                if (low400.indexOf("thinking") >= 0 || low400.indexOf("unknown") >= 0 ||
                    low400.indexOf("invalid") >= 0 || low400.indexOf("unsupported") >= 0 || low400.indexOf("extra") >= 0) {
                    forceNoThinking = true;
                    if (!usedThinkingRetry) {
                        usedThinkingRetry = true;
                        maxAttempts++;
                    }
                    if (triedCalls > 0) triedCalls--;
                    continue;
                }
            }
            if (DS_AUTH_STATUSES[dsStatus]) {
                deadDsIdx[i] = true;
                if (!dsState.dsAuthDead) dsState.dsAuthDead = {};
                dsState.dsAuthDead[dsFp] = dsRespTime + DS_COOLDOWN_AUTH_MS;
                llmSaveState(dsState);
                if (typeof llmRecordError === "function") {
                    llmRecordError("DS_AUTH", "Tạm ngắt DeepSeek key #" + (i + 1) + " 6h sau HTTP " + dsStatus);
                }
                if (dsKeys.length > 1) continue;
                return { text: "", finishReason: "", error: lastError, keyIndex: i };
            }
            if (DS_ROTATE_STATUSES[dsStatus] || dsStatus === 0) {
                if (dsKeys.length > 1) llmSaveState(dsState);
                continue;
            }
            return { text: "", finishReason: "", error: lastError, keyIndex: i };
        }

        if (!data) {
            lastError = "DeepSeek [" + activeModel + "] trả về JSON không hợp lệ/bị cụt (len=" + rawText.length + ")";
            continue;
        }

        var choice = data && data.choices && data.choices.length > 0 ? data.choices[0] : null;
        var message = choice && choice.message ? choice.message : null;
        var text = llmStripThinkTags(message && message.content ? String(message.content) : "");
        var rawFinish = choice && choice.finish_reason ? String(choice.finish_reason) : "";
        var finish = rawFinish === "length" ? "max_tokens" : rawFinish;
        if (!text) {
            var hasReasoning = Boolean(message && message.reasoning_content);
            lastError = "DeepSeek [" + activeModel + "] trả về rỗng (finish=" + (finish || "none") + (hasReasoning ? ", chỉ có reasoning" : "") + ")";
            continue;
        }
        if (dsKeys.length > 1) llmSaveState(dsState);
        llmRecordDailyUsage("deepseek", true, dsRespTime);
        return { text: text, finishReason: finish, error: "", keyIndex: i };
    }
    return { text: "", finishReason: "", error: lastError || "Không có DeepSeek API key khả dụng", keyIndex: -1 };
}

function llmNormalizeDeepSeekEndpoint(raw) {
    var url = String(raw || DS_DEFAULT_ENDPOINT).trim().replace(/\/+$/, "");
    if (!url) return DS_DEFAULT_ENDPOINT;
    url = url.replace(/^https?:\/\/gitapihub\.com(?=\/|$)/i, "https://api.gitapihub.com");
    if (/\/chat\/completions$/i.test(url)) return url;
    if (/\/v1$/i.test(url)) return url + "/chat/completions";
    return url + "/v1/chat/completions";
}

function llmStripThinkTags(text) {
    return String(text || "")
        .replace(/<(think|thought|reasoning)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "")
        .replace(/^\s*<(?:think|thought|reasoning)\b[^>]*>[\s\S]*$/i, "")
        .replace(/<raw_chinese\b[^>]*>[\s\S]*?<\/raw_chinese\s*>/gi, "")
        .replace(/<raw_chinese\b[^>]*>[^\r\n]*/gi, "")
        .replace(/<(story_state|previous_tail|glossary|source_task|pronoun_rules|hard_pronoun_lock|prose_examples|relationships)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "")
        .replace(/<\/?(?:think|thought|reasoning|story_state|previous_tail|glossary|source_task|pronoun_rules|hard_pronoun_lock|prose_examples|relationships|raw_chinese|qt_draft)\b[^>]*>/gi, "")
        .trim();
}

function llmExtractJsonObject(text) {
    var clean = llmStripThinkTags(text).replace(/^```[^\n]*\n([\s\S]*?)\n```$/, "$1").trim();
    try {
        return JSON.parse(clean);
    } catch (e) {}
    var start = clean.indexOf("{");
    var end = clean.lastIndexOf("}");
    if (start >= 0 && end > start) {
        try {
            return JSON.parse(clean.substring(start, end + 1));
        } catch (e2) {}
    }
    return null;
}

function llmShouldDeepSeekRescue(geminiError, geminiFinishReason) {
    if (!llmHasDeepSeek() || !llmReadBoolConfig("deepseek_rescue_fallback", true)) return false;
    var err = String(geminiError || "").toLowerCase();
    var fin = String(geminiFinishReason || "").toLowerCase();
    if (fin === "prohibited_content" || fin === "safety" || fin === "blocklist" || fin === "recitation" || fin === "max_tokens") return true;
    if (err.indexOf("prohibited_content") >= 0 || err.indexOf("safety") >= 0 || err.indexOf("chặn nội dung") >= 0 || err.indexOf("từ chối trả về") >= 0) return true;
    if (err.indexOf("nội dung rỗng") >= 0 || err.indexOf("candidates rỗng") >= 0 || err.indexOf("không trả về kết quả") >= 0 || err.indexOf("phản hồi rỗng") >= 0) return true;
    if (err.indexOf("http 429") >= 0 || err.indexOf("hạn mức") >= 0 || err.indexOf("quota") >= 0 || err.indexOf("resource_exhausted") >= 0 || err.indexOf("http 401") >= 0 || err.indexOf("http 403") >= 0 || err.indexOf("http 404") >= 0 || err.indexOf("http 408") >= 0 || err.indexOf("http 500") >= 0 || err.indexOf("http 502") >= 0 || err.indexOf("http 503") >= 0 || err.indexOf("http 504") >= 0 || err.indexOf("http 52") >= 0 || err.indexOf("524") >= 0 || err.indexOf("quá tải") >= 0 || err.indexOf("overloaded") >= 0 || err.indexOf("unavailable") >= 0 || err.indexOf("high demand") >= 0 || err.indexOf("json không hợp lệ") >= 0 || err.indexOf("timeout") >= 0 || err.indexOf("timed out") >= 0 || err.indexOf("lỗi kết nối") >= 0 || err.indexOf("socket") >= 0 || err.indexOf("network") >= 0 || err.indexOf("connection") >= 0 || err.indexOf("không có gemini api key") >= 0) return true;
    return false;
}

// === Portable Rolling Context Bridge + DeepSeek Story State ===
function llmLoadStoryState(bookId) {
    if (!bookId || !llmReadBoolConfig("use_context_bridge", true)) return "";
    try {
        var raw = localStorage.getItem(LLM_STORY_STATE_PREFIX + String(bookId));
        return raw ? String(raw).trim() : "";
    } catch (e) {
        return "";
    }
}

function llmSaveStoryState(bookId, stateText) {
    if (!bookId || !stateText || !llmReadBoolConfig("use_context_bridge", true)) return;
    try {
        var storyBanRe = /(?:^|[\s,;:(\-\/])(?:tôi|tớ|cậu|bạn|anh\s*-\s*em|em\s*-\s*anh|chị\s*-\s*em|chú\s*-\s*cháu|bác\s*-\s*cháu|con\s*-\s*mẹ|mẹ\s*-\s*con|anh\s+ấy|cô\s+ấy)(?=$|[\s,;:.!\?)\-\/])/i;
        var cleaned = String(stateText).replace(/<\/?[a-zA-Z][^>\r\n]*>/g, " ").replace(/\r\n/g, "\n").replace(/[ \t]{2,}/g, " ").trim();
        // Chống ghi đè mù bởi chuỗi rác ngắn hoặc câu meta không có nội dung mới
        if (cleaned.length < 30) return;
        if (/^(?:\.{2,}|-{2,}|…+|n\/a|none|null|undefined|không có|chưa rõ|无变化|无更新|未变化)$/i.test(cleaned)) return;
        if (/^(?:giữ nguyên|không có thay đổi|không có tình tiết mới|trạng thái (?:cũ|không đổi)|như cũ|chương này chỉ là lời tác giả)/i.test(cleaned)) return;
        var prev = String(localStorage.getItem(LLM_STORY_STATE_PREFIX + String(bookId)) || "").trim();
        if (prev.length >= 100 && cleaned.length < 50) return;
        if (prev && /\[XƯNG HÔ\]/i.test(prev) && !/xưng\s+hô/i.test(cleaned) && !/\[xung\s+ho\]/i.test(cleaned)) {
            var addrIdx = prev.search(/\[XƯNG HÔ\]/i);
            var prevAddr = addrIdx >= 0 ? prev.substring(addrIdx).trim() : "";
            var nextSec = prevAddr.length > 9 ? prevAddr.substring(9).search(/\n\s*\[[^\r\n\]]{2,25}\]/) : -1;
            if (nextSec >= 0) prevAddr = prevAddr.substring(0, nextSec + 9).trim();
            if (prevAddr.length > 260) {
                var addrCut = prevAddr.lastIndexOf(" ", 260);
                prevAddr = prevAddr.substring(0, addrCut > 160 ? addrCut : 260).trim();
            }
            if (prevAddr && !storyBanRe.test(prevAddr)) {
                if (cleaned.length + 1 + prevAddr.length > LLM_STORY_STATE_MAX_CHARS) {
                    var maxBody = Math.max(120, LLM_STORY_STATE_MAX_CHARS - prevAddr.length - 1);
                    var bodyCut = cleaned.lastIndexOf(" ", maxBody);
                    cleaned = cleaned.substring(0, bodyCut > maxBody - 80 ? bodyCut : maxBody).trim();
                }
                cleaned = cleaned + "\n" + prevAddr;
            }
        }
        if (cleaned.length > LLM_STORY_STATE_MAX_CHARS) {
            var cut = cleaned.lastIndexOf(" ", LLM_STORY_STATE_MAX_CHARS);
            cleaned = cleaned.substring(0, cut > LLM_STORY_STATE_MAX_CHARS - 120 ? cut : LLM_STORY_STATE_MAX_CHARS).trim();
        }
        if (cleaned) {
            localStorage.setItem(LLM_STORY_STATE_PREFIX + String(bookId), cleaned);
            llmTouchBookStorage(bookId);
        }
    } catch (e) {}
}

function llmLoadContextBridge(bookId) {
    if (!bookId || !llmReadBoolConfig("use_context_bridge", true)) return "";
    try {
        var raw = localStorage.getItem(LLM_CONTEXT_BRIDGE_PREFIX + String(bookId));
        return raw ? String(raw).trim() : "";
    } catch (e) {
        return "";
    }
}

function llmSaveContextBridge(bookId, translatedText, minChars) {
    if (!bookId || !translatedText || !llmReadBoolConfig("use_context_bridge", true)) return;
    try {
        var cleaned = String(translatedText).replace(/\r\n/g, "\n").trim();
        var minLen = typeof minChars === "number" && minChars > 0 ? minChars : 80;
        if (cleaned.length < minLen) return;
        var paragraphs = cleaned.split(/\n+/).filter(function (p) { return p.trim().length > 0; });
        var tail = "";
        for (var i = paragraphs.length - 1; i >= 0; i--) {
            var p = paragraphs[i].trim();
            if (!tail) {
                tail = p;
            } else if (tail.length + p.length + 1 <= LLM_CONTEXT_BRIDGE_MAX_CHARS) {
                tail = p + "\n" + tail;
            } else {
                break;
            }
        }
        if (tail.length > LLM_CONTEXT_BRIDGE_MAX_CHARS) {
            tail = tail.substring(tail.length - LLM_CONTEXT_BRIDGE_MAX_CHARS).trim();
        }
        if (tail) {
            localStorage.setItem(LLM_CONTEXT_BRIDGE_PREFIX + String(bookId), tail);
            llmTouchBookStorage(bookId);
        }
    } catch (e) {}
}

// DeepSeek làm 1 lượt gọi JSON gọn nhẹ để CÙNG LÚC cập nhật trạng thái mạch truyện (story_state) và học tên riêng mới (memory)
// Luôn non-fatal: nếu DeepSeek lỗi hoặc chậm thì bỏ qua êm ái, không bao giờ làm hỏng bản dịch chương!
function llmPeekSyncCounter(bookId) {
    var key = LLM_DS_SYNC_COUNT_PREFIX + String(bookId);
    var count = 0;
    try {
        var raw = parseInt(String(localStorage.getItem(key) || ""), 10);
        if (!isNaN(raw) && raw >= 0) count = raw;
    } catch (e) {}
    return count + 1;
}

function llmCommitSyncCounter(bookId, nextCount) {
    try {
        localStorage.setItem(LLM_DS_SYNC_COUNT_PREFIX + String(bookId), String(nextCount));
    } catch (e) {}
}

function llmTouchBookStorage(bookId) {
    if (!bookId) return;
    var bid = String(bookId);
    try {
        var now = new Date().getTime();
        var list = [];
        try {
            var raw = localStorage.getItem(LLM_BOOK_LRU_KEY);
            if (raw) {
                var parsed = JSON.parse(String(raw));
                if (Array.isArray(parsed)) list = parsed;
            }
        } catch (eP) { list = []; }
        var last = list.length > 0 ? list[list.length - 1] : null;
        if (last && last.id === bid && (now - Number(last.at || 0)) < 300000) return;

        var nextList = [];
        for (var i = 0; i < list.length; i++) {
            if (list[i] && list[i].id && list[i].id !== bid) {
                nextList.push(list[i]);
            }
        }
        nextList.push({ id: bid, at: now });
        while (nextList.length > LLM_MAX_TRACKED_BOOKS) {
            var evicted = nextList.shift();
            if (evicted && evicted.id) {
                var eid = String(evicted.id);
                localStorage.removeItem(LLM_STORY_STATE_PREFIX + eid);
                localStorage.removeItem(LLM_CONTEXT_BRIDGE_PREFIX + eid);
                localStorage.removeItem(LLM_MAX_CHAPTER_PREFIX + eid);
                localStorage.removeItem(LLM_DS_SYNC_COUNT_PREFIX + eid);
                localStorage.removeItem(LLM_CTX_TICK_PREFIX + eid);
                localStorage.removeItem(LLM_QT_PENDING_PREFIX + eid);
                localStorage.removeItem(LLM_QT_SYNC_LOG_PREFIX + eid);
                localStorage.removeItem("memory_languages_" + eid);
            }
        }
        localStorage.setItem(LLM_BOOK_LRU_KEY, JSON.stringify(nextList));
    } catch (e) {}
}

// === Timeline Guard & Character Relationship Graph (v63) ===
function llmExtractChapterNumber(text) {
    var head = String(text || "").substring(0, 180);
    var m = head.match(/第\s*([0-9]{1,6})\s*[章回节話话]/);
    if (!m) m = head.match(/(?:chương|hồi)\s*([0-9]{1,6})\b/i);
    if (m && m[1]) {
        var n = parseInt(m[1], 10);
        if (!isNaN(n) && n > 0) return n;
    }
    return 0;
}

function llmLoadMaxChapter(bookId) {
    if (!bookId) return 0;
    try {
        var n = parseInt(String(localStorage.getItem(LLM_MAX_CHAPTER_PREFIX + String(bookId)) || "0"), 10);
        return isNaN(n) || n < 0 ? 0 : n;
    } catch (e) {
        return 0;
    }
}

function llmSaveMaxChapter(bookId, chNum) {
    var n = parseInt(String(chNum || "0"), 10);
    if (!bookId || isNaN(n) || n <= 0) return;
    var curMax = llmLoadMaxChapter(bookId);
    if (n > curMax) {
        try {
            localStorage.setItem(LLM_MAX_CHAPTER_PREFIX + String(bookId), String(n));
            llmTouchBookStorage(bookId);
        } catch (e) {}
    }
}

function llmIsReTranslatingOldChapter(bookId, curCh) {
    var c = parseInt(String(curCh || "0"), 10);
    if (!bookId || isNaN(c) || c <= 0) return false;
    var maxCh = llmLoadMaxChapter(bookId);
    return maxCh > 0 && c < maxCh - 1;
}

function llmNormalizeGender(g) {
    var s = String(g || "").toLowerCase().trim();
    if (s === "nam" || s === "male" || s === "m" || s === "boy" || s === "man") return "nam";
    if (s === "nữ" || s === "nu" || s === "female" || s === "f" || s === "girl" || s === "woman") return "nữ";
    return "?";
}

function llmIsImmutableRelation(rel) {
    var s = String(rel || "").toLowerCase();
    if (!s) return false;
    return /(?:cha|bố|phụ|mẹ|mẫu|con\s+(?:trai|gái|ruột)|cha\s*-?\s*con|mẹ\s*-?\s*con|bố\s*-?\s*con|anh\s+(?:trai|ruột)|em\s+(?:trai|gái|ruột)|chị\s+(?:gái|ruột)|ông|bà|cháu|vợ|chồng|phu\s+thê|huynh\s+muội|tỷ\s+đệ|phụ\s+tử|mẫu\s+tử|huyết\s+thống|gia\s+đình|ruột)/i.test(s);
}

function llmSanitizeRelationAddr(addr) {
    var s = String(addr || "").replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim();
    if (!s) return "";
    // Remove forbidden Vietnamese kinship/modern pronouns so graph never poisons prompts
    var banRe = /(?:^|[\s,;:.\-\/()“"'])(?:anh\s+ấy|anh\s+ta|cô\s+ấy|cô\s+ta|chị\s+ấy|chị\s+ta|cậu\s+ấy|cậu\s+ta|chúng\s+tôi|chúng\s+mình|các\s+bạn|bọn\s+tôi|bọn\s+em|tôi|tớ|cậu|mình|bạn|tao|mày|chị\s*[\/\-]\s*em|anh\s*[\/\-]\s*em|chú\s*[\/\-]\s*cháu|bác\s*[\/\-]\s*cháu|bố\s*[\/\-]\s*con)(?=$|[\s,;:.\-\/()”"'])/i;
    if (banRe.test(s)) return "";
    var pairCheck = /(?:^|[\s,;:.\-\/()“"'])(?:chị|anh)(?=$|[\s,;:.\-\/()”"'])/i.test(s) &&
        /(?:^|[\s,;:.\-\/()“"'])em(?=$|[\s,;:.\-\/()”"'])/i.test(s);
    if (pairCheck) return "";
    var chuChauCheck = /(?:^|[\s,;:.\-\/()“"'])(?:chú|bác)(?=$|[\s,;:.\-\/()”"'])/i.test(s) &&
        /(?:^|[\s,;:.\-\/()“"'])cháu(?=$|[\s,;:.\-\/()”"'])/i.test(s);
    if (chuChauCheck) return "";
    return s.length > 60 ? s.substring(0, 60).trim() : s;
}

function llmLoadRelationshipGraph(bookId) {
    var graph = { nodes: {}, edges: {}, nodeCount: 0, edgeCount: 0, total: 0 };
    if (!bookId) return graph;
    try {
        if (typeof localDatabase === "undefined" || !localDatabase || typeof localDatabase.count !== "function") {
            return graph;
        }
        var total = Number(localDatabase.count(String(bookId), LLM_RELATIONSHIP_TABLE)) || 0;
        if (total <= 0) return graph;
        var limit = Math.min(total, LLM_MAX_REL_ROWS);
        var rows = localDatabase.list(String(bookId), LLM_RELATIONSHIP_TABLE, 0, limit);
        if (!rows || !rows.length) return graph;
        for (var i = 0; i < rows.length; i++) {
            var row = rows[i];
            if (!row || !row.key || !row.value) continue;
            var k = String(row.key);
            var parsed = null;
            try { parsed = JSON.parse(String(row.value)); } catch (eP) {}
            if (!parsed || typeof parsed !== "object") continue;
            if (k.indexOf("c:") === 0 || parsed.t === "c") {
                graph.nodes[k] = parsed;
                graph.nodeCount++;
            } else if (k.indexOf("r:") === 0 || parsed.t === "r") {
                graph.edges[k] = parsed;
                graph.edgeCount++;
            }
        }
        graph.total = graph.nodeCount + graph.edgeCount;
    } catch (e) {}
    return graph;
}

function llmMergeRelationshipItems(bookId, items, curCh, isOldChapter) {
    if (!bookId || !Array.isArray(items) || items.length === 0) return 0;
    if (!llmReadBoolConfig("use_relationship_graph", true)) return 0;
    if (typeof localDatabase === "undefined" || !localDatabase || typeof localDatabase.upsertAll !== "function") return 0;

    var ch = parseInt(String(curCh || "0"), 10);
    if (isNaN(ch) || ch < 0) ch = 0;
    var graph = llmLoadRelationshipGraph(bookId);
    var dirty = {};
    var curTotal = graph.total;

    function upsertNode(name, src, gender, role) {
        var nm = String(name || "").replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim();
        if (!nm || nm.length < 2 || nm.length > 40) return;
        var key = "c:" + nm.toLowerCase();
        var s = String(src || "").replace(/[\r\n\t]+/g, "").trim();
        var g = llmNormalizeGender(gender);
        var rl = String(role || "").replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim();
        if (rl.length > 40) rl = rl.substring(0, 40).trim();

        var existing = graph.nodes[key];
        if (!existing) {
            if (curTotal >= LLM_MAX_REL_ROWS) return;
            existing = { t: "c", name: nm, src: s, g: g, role: rl, hits: 1, firstCh: ch, lastCh: ch, pendingG: "", pendingR: "" };
            graph.nodes[key] = existing;
            graph.nodeCount++;
            curTotal++;
            dirty[key] = existing;
            return;
        }
        var changed = false;
        if (!existing.src && s) { existing.src = s; changed = true; }
        var isPastWrite = Boolean(isOldChapter && ch > 0 && Number(existing.lastCh || 0) > ch);
        if (g !== "?") {
            if (!existing.g || existing.g === "?") {
                existing.g = g;
                existing.hits = Number(existing.hits || 0) + 1;
                existing.pendingG = "";
                changed = true;
            } else if (existing.g === g) {
                existing.hits = Number(existing.hits || 0) + 1;
                if (existing.pendingG) existing.pendingG = "";
                changed = true;
            } else if (!isPastWrite) {
                var eHits = Number(existing.hits || 1);
                if (eHits < 3 && ch >= Number(existing.lastCh || 0)) {
                    existing.g = g;
                    existing.hits = 2;
                    existing.pendingG = "";
                    changed = true;
                } else if (eHits >= 3) {
                    // Smart Quorum: require 2 consecutive syncs agreeing before self-healing
                    if (existing.pendingG === g) {
                        existing.g = g;
                        existing.hits = 2;
                        existing.pendingG = "";
                        changed = true;
                    } else {
                        existing.pendingG = g;
                        changed = true;
                    }
                }
            }
        }
        if (rl && !isPastWrite) {
            if (!existing.role) {
                existing.role = rl;
                changed = true;
            } else if (existing.role !== rl && Number(existing.hits || 1) < 3 && rl.length >= existing.role.length) {
                existing.role = rl;
                changed = true;
            }
        }
        if (ch > Number(existing.lastCh || 0)) {
            existing.lastCh = ch;
            changed = true;
        }
        if (ch > 0 && (!existing.firstCh || ch < Number(existing.firstCh))) {
            existing.firstCh = ch;
            changed = true;
        }
        if (changed) dirty[key] = existing;
    }

    function upsertEdge(fromName, toName, rel, addr, immOpt) {
        var a = String(fromName || "").replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim();
        var b = String(toName || "").replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim();
        var r = String(rel || "").replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim();
        if (!a || !b || !r || a.toLowerCase() === b.toLowerCase() || a.length > 40 || b.length > 40) return;
        if (r.length > 40) r = r.substring(0, 40).trim();
        var cleanAddr = llmSanitizeRelationAddr(addr);
        var isImm = immOpt === true || llmIsImmutableRelation(r);
        var key = "r:" + a.toLowerCase() + "|" + b.toLowerCase();
        var existing = graph.edges[key];
        if (!existing) {
            if (curTotal >= LLM_MAX_REL_ROWS) return;
            existing = { t: "r", a: a, b: b, rel: r, addr: cleanAddr, im: isImm, hits: 1, firstCh: ch, lastCh: ch, pendingRel: "" };
            graph.edges[key] = existing;
            graph.edgeCount++;
            curTotal++;
            dirty[key] = existing;
            return;
        }
        var changed = false;
        var isPastWrite = Boolean(isOldChapter && ch > 0 && Number(existing.lastCh || 0) > ch);
        if (isPastWrite) {
            // Safe-Merge only when re-translating older chapter
            if (!existing.addr && cleanAddr) { existing.addr = cleanAddr; changed = true; }
            if (ch > 0 && (!existing.firstCh || ch < Number(existing.firstCh))) { existing.firstCh = ch; changed = true; }
            if (changed) dirty[key] = existing;
            return;
        }
        if (existing.rel.toLowerCase() === r.toLowerCase()) {
            existing.hits = Number(existing.hits || 0) + 1;
            if (cleanAddr && !existing.addr) existing.addr = cleanAddr;
            if (existing.pendingRel) existing.pendingRel = "";
            if (isImm && !existing.im) existing.im = true;
            changed = true;
        } else {
            var eHits = Number(existing.hits || 1);
            var isForwardDynamic = !existing.im && ch > Number(existing.lastCh || 0);
            if (isForwardDynamic) {
                // Dynamic relation progression (e.g. kẻ thù -> đồng minh) in newer chapter
                existing.rel = r;
                if (cleanAddr) existing.addr = cleanAddr;
                existing.im = isImm;
                existing.hits = 1;
                existing.pendingRel = "";
                changed = true;
            } else if (eHits < 3) {
                existing.rel = r;
                if (cleanAddr) existing.addr = cleanAddr;
                existing.im = isImm;
                existing.hits = 2;
                existing.pendingRel = "";
                changed = true;
            } else if (existing.pendingRel && existing.pendingRel.toLowerCase() === r.toLowerCase()) {
                // Smart Quorum: 2nd consecutive sync agreeing -> self-heal
                existing.rel = r;
                if (cleanAddr) existing.addr = cleanAddr;
                existing.im = isImm;
                existing.hits = 2;
                existing.pendingRel = "";
                changed = true;
            } else {
                existing.pendingRel = r;
                changed = true;
            }
        }
        if (ch > Number(existing.lastCh || 0)) {
            existing.lastCh = ch;
            changed = true;
        }
        if (ch > 0 && (!existing.firstCh || ch < Number(existing.firstCh))) {
            existing.firstCh = ch;
            changed = true;
        }
        if (changed) dirty[key] = existing;
    }

    for (var i = 0; i < items.length; i++) {
        var it = items[i];
        if (!it || typeof it !== "object") continue;
        if (it.from && it.to) {
            upsertNode(it.from, it.fromSrc || "", it.fromGender || "", it.fromRole || "");
            upsertNode(it.to, it.toSrc || "", it.toGender || "", it.toRole || "");
            if (it.relation) {
                upsertEdge(it.from, it.to, it.relation, it.address || "", it.immutable === true);
            }
        } else if (it.name) {
            upsertNode(it.name, it.src || "", it.gender || "", it.role || "");
        }
    }

    var records = [];
    for (var dk in dirty) {
        if (dirty.hasOwnProperty(dk)) {
            records.push({ key: dk, value: JSON.stringify(dirty[dk]) });
        }
    }
    if (records.length === 0) return 0;
    try {
        localDatabase.upsertAll(String(bookId), LLM_RELATIONSHIP_TABLE, records);
        return records.length;
    } catch (e) {
        return 0;
    }
}

function llmBuildRelationshipPrompt(bookId, text, qtDraft, curCh, isOldChapter) {
    if (!bookId || !llmReadBoolConfig("use_relationship_graph", true)) return "";
    var graph = llmLoadRelationshipGraph(bookId);
    if (graph.total === 0) return "";

    var rawText = String(text || "");
    var lowQt = String(qtDraft || "").toLowerCase();
    var ch = parseInt(String(curCh || "0"), 10);
    if (isNaN(ch) || ch < 0) ch = 0;

    function countNodeInChapter(node) {
        var c = 0;
        if (node.src && rawText.indexOf(node.src) >= 0) {
            var p1 = 0;
            while (c < 20) {
                var idx1 = rawText.indexOf(node.src, p1);
                if (idx1 < 0) break;
                c++;
                p1 = idx1 + node.src.length;
            }
        }
        var lowName = String(node.name || "").toLowerCase();
        if (lowName && lowQt && lowQt.indexOf(lowName) >= 0) {
            var p2 = 0;
            while (c < 20) {
                var idx2 = lowQt.indexOf(lowName, p2);
                if (idx2 < 0) break;
                c++;
                p2 = idx2 + lowName.length;
            }
        }
        return c;
    }

    var presentNodes = [];
    var presentMap = {};
    for (var nk in graph.nodes) {
        if (!graph.nodes.hasOwnProperty(nk)) continue;
        var nd = graph.nodes[nk];
        if (!nd || !nd.name) continue;
        var cnt = countNodeInChapter(nd);
        if (cnt > 0) {
            presentNodes.push({ node: nd, cnt: cnt, hits: Number(nd.hits || 0) });
            presentMap[String(nd.name).toLowerCase()] = true;
        }
    }
    presentNodes.sort(function (x, y) {
        if (y.cnt !== x.cnt) return y.cnt - x.cnt;
        return y.hits - x.hits;
    });

    var matchedEdges = [];
    for (var ek in graph.edges) {
        if (!graph.edges.hasOwnProperty(ek)) continue;
        var ed = graph.edges[ek];
        if (!ed || !ed.a || !ed.b || !ed.rel) continue;
        // Timeline Guard on read: hide future dynamic edges when re-translating older chapter
        if (isOldChapter && ch > 0 && !ed.im && Number(ed.firstCh || 0) > ch) continue;
        var aLow = String(ed.a).toLowerCase();
        var bLow = String(ed.b).toLowerCase();
        var aHere = Boolean(presentMap[aLow] || (lowQt && lowQt.indexOf(aLow) >= 0));
        var bHere = Boolean(presentMap[bLow] || (lowQt && lowQt.indexOf(bLow) >= 0));
        if (aHere && bHere) {
            matchedEdges.push({ edge: ed, both: 2, hits: Number(ed.hits || 0) });
        } else if (ed.im && (aHere || bHere)) {
            matchedEdges.push({ edge: ed, both: 1, hits: Number(ed.hits || 0) });
        }
    }
    matchedEdges.sort(function (x, y) {
        if (y.both !== x.both) return y.both - x.both;
        return y.hits - x.hits;
    });

    if (presentNodes.length === 0 && matchedEdges.length === 0) return "";

    var header = "<relationships>\nSƠ ĐỒ NHÂN VẬT & QUAN HỆ TRONG CHƯƠNG (giữ đúng giới tính/vai vế; đại từ vẫn khóa cứng theo <hard_pronoun_lock>):\n";
    var footer = "\n</relationships>";
    var budget = LLM_MAX_REL_PROMPT_CHARS - header.length - footer.length;
    var parts = [];

    if (presentNodes.length > 0) {
        var nItems = [];
        for (var pi = 0; pi < presentNodes.length && pi < 10; pi++) {
            var pnd = presentNodes[pi].node;
            var meta = [];
            if (pnd.g && pnd.g !== "?") meta.push(pnd.g);
            if (pnd.role) meta.push(pnd.role);
            nItems.push(pnd.name + (meta.length > 0 ? (" (" + meta.join(", ") + ")") : ""));
        }
        var nLine = "- Nhân vật: " + nItems.join(", ");
        if (nLine.length <= budget) {
            parts.push(nLine);
            budget -= nLine.length + 1;
        }
    }

    if (matchedEdges.length > 0 && budget > 25) {
        var eItems = [];
        var used = 11; // "- Quan hệ: "
        for (var ei = 0; ei < matchedEdges.length && ei < 12; ei++) {
            var med = matchedEdges[ei].edge;
            var itemStr = med.a + " -> " + med.b + ": " + med.rel + (med.addr ? (" (" + med.addr + ")") : "");
            var addLen = itemStr.length + (eItems.length > 0 ? 3 : 0);
            if (used + addLen > budget) break;
            eItems.push(itemStr);
            used += addLen;
        }
        if (eItems.length > 0) {
            parts.push("- Quan hệ: " + eItems.join(" | "));
        }
    }

    if (parts.length === 0) return "";
    return header + parts.join("\n") + footer;
}

function llmDeepSeekSyncContextAndMemory(bookId, original, translated, sourceName, targetName, memoryPrompt, syncTimeoutMs, apiKeys, primaryModel, deadlineMs, curCh, isOldChapter) {
    if (!bookId) {
        return { storyState: "", memory: [], mode: "off" };
    }

    var useBridge = llmReadBoolConfig("use_context_bridge", true);
    var intervalRaw = parseInt(llmReadConfig("deepseek_memory_interval", "4"), 10);
    var interval = isNaN(intervalRaw) || intervalRaw < 0 ? 4 : intervalRaw;
    var ctxIntervalRaw = parseInt(llmReadConfig("context_sync_interval", "2"), 10);
    var ctxInterval = isNaN(ctxIntervalRaw) || ctxIntervalRaw < 1 ? 1 : ctxIntervalRaw;
    var tick = 1;
    try {
        var rawTick = parseInt(String(localStorage.getItem(LLM_CTX_TICK_PREFIX + String(bookId)) || ""), 10);
        if (!isNaN(rawTick) && rawTick >= 0) tick = rawTick + 1;
        localStorage.setItem(LLM_CTX_TICK_PREFIX + String(bookId), String(tick));
        llmTouchBookStorage(bookId);
    } catch (eTick) {}

    var count = llmPeekSyncCounter(bookId);
    var includeMemory = interval > 0 && ((tick - 1) % interval === 0 || interval === 1);
    if (!useBridge && !includeMemory) {
        return { storyState: "", memory: [], mode: "off" };
    }
    if (!includeMemory && ctxInterval > 1 && ((tick - 1) % ctxInterval) !== 0) {
        return { storyState: "", memory: [], mode: "skip" };
    }

    var useDs = llmReadBoolConfig("deepseek_context_engine", false) && llmHasDeepSeek();
    var gemKeys = (Array.isArray(apiKeys) && apiKeys.length > 0) ? apiKeys : llmReadGeminiKeys();
    if (!useDs && gemKeys.length === 0) {
        return { storyState: "", memory: [], mode: "off" };
    }

    var prevState = llmLoadStoryState(bookId);
    var instruction;
    var userText = "";
    var maxTokens;

    var wantRelGraph = includeMemory && llmReadBoolConfig("use_relationship_graph", true);
    if (includeMemory) {
        instruction = "Bạn là bộ não điều phối ngữ cảnh cho hệ thống dịch truyện từ " + sourceName + " sang " + targetName + ". " +
            "Dựa trên TRẠNG THÁI CŨ (nếu có), NGUYÊN VĂN và BẢN DỊCH chương vừa xong, hãy trả về DUY NHẤT 1 đối tượng JSON hợp lệ (không Markdown) gồm " + (wantRelGraph ? "3" : "2") + " trường:\n" +
            "1) \"story_state\" (chuỗi tiếng Việt súc tích tối đa 140 từ): gồm 2 phần rõ ràng: [BỐI CẢNH] bối cảnh/phó bản và tình tiết kết chương; [XƯNG HÔ] chỉ ghi danh xưng và cặp khóa cứng (CHỈ dùng ta - ngươi hoặc ta - ngài, vd: Lâm Ngự -> Phùng lão sư: gọi Phùng lão sư, ta - ngài). CẤM ghi tôi/tớ/cậu/bạn/anh-em/chú-cháu/con-mẹ vào story_state.\n" +
            "2) \"memory\" (mảng tối đa 15 phần tử): chỉ gồm tên riêng, địa danh, tổ chức, đạo cụ hoặc thuật ngữ MỚI chưa có trong bộ nhớ; mỗi phần tử có {source, target, kind, note} với source là chuỗi chính xác trong nguyên văn, kind thuộc character|place|organization|term." +
            (wantRelGraph
                ? "\n3) \"relations\" (mảng tối đa 8 phần tử): chỉ gồm nhân vật/quan hệ nổi bật rõ ràng trong chương; mỗi phần tử có {from, to, fromGender:\"nam|nữ|?\", toGender:\"nam|nữ|?\", fromSrc, toSrc, relation, address}. address chỉ ghi danh xưng (vd: gọi \"cha\", gọi \"sư phụ\", ta - ngươi); CẤM ghi tôi/tớ/cậu/bạn/chị-em/anh-em/chú-cháu/bố-con."
                : "");
        if (memoryPrompt) instruction += "\n\nBỘ NHỚ HIỆN CÓ:\n" + memoryPrompt;
        if (prevState) userText += "TRẠNG THÁI NGỮ CẢNH CŨ:\n" + prevState + "\n\n";
        userText += "NGUYÊN VĂN:\n" + String(original || "").substring(0, 6000) +
            "\n\nBẢN DỊCH:\n" + String(translated || "").substring(0, 12000);
        maxTokens = 1536;
    } else {
        // Chế độ tiết kiệm ~50% input token: CHỈ gửi trích đầu+cuối bản dịch tiếng Việt để cập nhật mạch truyện & xưng hô
        instruction = "Bạn là bộ não điều phối ngữ cảnh truyện. Dựa trên TRẠNG THÁI CŨ (nếu có) và BẢN DỊCH chương vừa xong, hãy trả về DUY NHẤT 1 đối tượng JSON hợp lệ (không Markdown) có dạng {\"story_state\": \"<tóm tắt mạch truyện tiếng Việt>\"} (tối đa 140 từ tiếng Việt): gồm 2 phần [BỐI CẢNH] bối cảnh/phó bản & tình tiết kết chương và [XƯNG HÔ] chỉ ghi danh xưng và cặp khóa cứng ta - ngươi hoặc ta - ngài (CẤM ghi tôi/tớ/cậu/bạn/anh-em/chú-cháu/con-mẹ; nếu bản dịch vừa rồi lọt thì tự chuẩn hóa lại về ta - ngươi). Nếu chương quá ngắn hoặc là lời tác giả không có tình tiết mới, hãy giữ nguyên TRẠNG THÁI NGỮ CẢNH CŨ.";
        if (prevState) userText += "TRẠNG THÁI NGỮ CẢNH CŨ:\n" + prevState + "\n\n";
        var trFull = String(translated || "");
        var trSample = trFull.length <= 3500
            ? trFull
            : (trFull.substring(0, 1200).trim() + "\n[...]\n" + trFull.substring(trFull.length - 2300).trim());
        userText += "BẢN DỊCH CHƯƠNG VỪA XONG:\n" + trSample;
        maxTokens = 512;
    }

    try {
        var res;
        var reqTimeout = includeMemory ? (syncTimeoutMs || 25000) : Math.min(syncTimeoutMs || 12000, 12000);
        var syncAuxTier = includeMemory ? "smart" : "lite";
        if (useDs) {
            res = llmDeepSeekRequest(instruction, userText, { temperature: 0.1, maxTokens: maxTokens, json: true, deadlineMs: deadlineMs }, reqTimeout);
            if ((res.error || !res.text) && gemKeys.length > 0) {
                var fbModel = llmPickAnalysisModel(primaryModel, gemKeys, syncAuxTier);
                res = llmRequest(
                    gemKeys,
                    llmBuildBody(fbModel, instruction, userText, { temperature: 0.1, maxTokens: maxTokens, json: true, bookId: bookId, thinkingLevel: "MINIMAL", isAux: true, auxTier: syncAuxTier }),
                    reqTimeout,
                    deadlineMs
                );
            }
        } else {
            var analysisModel = llmPickAnalysisModel(primaryModel, gemKeys, syncAuxTier);
            res = llmRequest(
                gemKeys,
                llmBuildBody(analysisModel, instruction, userText, { temperature: 0.1, maxTokens: maxTokens, json: true, bookId: bookId, thinkingLevel: "MINIMAL", isAux: true, auxTier: syncAuxTier }),
                reqTimeout,
                deadlineMs
            );
        }
        if (res.error || !res.text) return { storyState: "", memory: [], mode: includeMemory ? "full" : "lite" };
        var parsed = llmExtractJsonObject(res.text);
        if (!parsed) return { storyState: "", memory: [], mode: includeMemory ? "full" : "lite" };
        llmCommitSyncCounter(bookId, count);
        var nextState = parsed && typeof parsed.story_state === "string" ? parsed.story_state.trim() : "";
        if (nextState && !isOldChapter) llmSaveStoryState(bookId, nextState);
        var rels = includeMemory && parsed && Array.isArray(parsed.relations) ? parsed.relations : [];
        if (wantRelGraph && rels.length > 0) {
            llmMergeRelationshipItems(bookId, rels, curCh || 0, Boolean(isOldChapter));
        }
        var mem = includeMemory && parsed && Array.isArray(parsed.memory) ? parsed.memory : [];
        return { storyState: isOldChapter ? "" : nextState, memory: mem, relations: rels, mode: includeMemory ? "full" : "lite" };
    } catch (e) {
        return { storyState: "", memory: [], mode: includeMemory ? "full" : "lite" };
    }
}

// === Nhật ký từ mới đã ghi sang từ điển QuickTranslator (để người dùng tự kiểm tra/sửa trong vBook) ===
function llmQtAppendSyncLog(bookId, source, target) {
    if (!bookId) return;
    try {
        var key = LLM_QT_SYNC_LOG_PREFIX + String(bookId);
        var list = [];
        try { list = JSON.parse(String(localStorage.getItem(key) || "[]")); } catch (eP) { list = []; }
        if (!Array.isArray(list)) list = [];
        list.push(String(source) + "=" + String(target));
        if (list.length > 30) list = list.slice(list.length - 30);
        localStorage.setItem(key, JSON.stringify(list));
        llmTouchBookStorage(bookId);
    } catch (e) {}
}

function llmQtLoadSyncLog(bookId) {
    if (!bookId) return [];
    try {
        var list = JSON.parse(String(localStorage.getItem(LLM_QT_SYNC_LOG_PREFIX + String(bookId)) || "[]"));
        return Array.isArray(list) ? list : [];
    } catch (e) {
        return [];
    }
}

function llmPacificDayKey(now) {
    var d = new Date((now || new Date().getTime()) - 8 * 3600000);
    var y = d.getUTCFullYear();
    var m = d.getUTCMonth() + 1;
    var day = d.getUTCDate();
    return String(y) + "-" + (m < 10 ? "0" + m : String(m)) + "-" + (day < 10 ? "0" + day : String(day));
}

function llmLoadDailyUsage(now) {
    var today = llmPacificDayKey(now);
    var empty = { day: today, models: {}, deepseek: { ok: 0, err: 0 }, events: {} };
    try {
        var parsed = JSON.parse(String(localStorage.getItem(LLM_DAILY_USAGE_KEY) || "{}"));
        if (!parsed || parsed.day !== today) return empty;
        if (!parsed.models || typeof parsed.models !== "object") parsed.models = {};
        if (!parsed.deepseek || typeof parsed.deepseek !== "object") parsed.deepseek = { ok: 0, err: 0 };
        if (!parsed.events || typeof parsed.events !== "object") parsed.events = {};
        return parsed;
    } catch (e) {
        return empty;
    }
}

function llmFlushDailyUsageErrors(pendingErrCounts, now) {
    if (!pendingErrCounts) return;
    var hasAny = false;
    for (var k in pendingErrCounts) {
        if (pendingErrCounts.hasOwnProperty(k) && pendingErrCounts[k] > 0) { hasAny = true; break; }
    }
    if (!hasAny) return;
    try {
        var usage = llmLoadDailyUsage(now);
        for (var m in pendingErrCounts) {
            if (!pendingErrCounts.hasOwnProperty(m) || pendingErrCounts[m] <= 0) continue;
            if (!usage.models[m]) usage.models[m] = { ok: 0, err: 0 };
            usage.models[m].err = Number(usage.models[m].err || 0) + pendingErrCounts[m];
        }
        localStorage.setItem(LLM_DAILY_USAGE_KEY, JSON.stringify(usage));
    } catch (e) {}
}

function llmRecordDailyUsage(providerOrModel, ok, now) {
    try {
        var usage = llmLoadDailyUsage(now);
        var key = String(providerOrModel || "unknown");
        if (key === "deepseek") {
            if (ok) usage.deepseek.ok = Number(usage.deepseek.ok || 0) + 1;
            else usage.deepseek.err = Number(usage.deepseek.err || 0) + 1;
        } else {
            if (!usage.models[key]) usage.models[key] = { ok: 0, err: 0 };
            if (ok) usage.models[key].ok = Number(usage.models[key].ok || 0) + 1;
            else usage.models[key].err = Number(usage.models[key].err || 0) + 1;
        }
        localStorage.setItem(LLM_DAILY_USAGE_KEY, JSON.stringify(usage));
    } catch (e) {}
}

// === Quản lý trạng thái Key & Quota theo cặp (Key, Model) cho Google Gemini Free Tier ===
var _LLM_FP_CACHE = {};

function llmKeyFingerprint(apiKey) {
    var str = String(apiKey || "");
    if (_LLM_FP_CACHE[str]) return _LLM_FP_CACHE[str];
    var hash = 5381;
    for (var i = 0; i < str.length; i++) {
        hash = ((hash << 5) + hash + str.charCodeAt(i)) & 0x7fffffff;
    }
    var tail = str.length >= 4 ? str.substring(str.length - 4) : str;
    var fp = "k" + hash.toString(36) + "_" + tail;
    _LLM_FP_CACHE[str] = fp;
    return fp;
}

function llmNextPacificMidnightMs(now) {
    var ptOffsetMs = -8 * 3600000;
    var ptNow = now + ptOffsetMs;
    var dayMs = 86400000;
    var nextPtMidnight = (Math.floor(ptNow / dayMs) + 1) * dayMs;
    var targetUtc = nextPtMidnight - ptOffsetMs + 60000;
    var diff = targetUtc - now;
    if (diff < 300000) return now + 300000;
    if (diff > dayMs + 60000) return now + dayMs;
    return targetUtc;
}

function llmLoadState(now) {
    var state = { cursor: 0, dsCursor: 0, cursorByModel: {}, stickyByBook: {}, authDead: {}, dsAuthDead: {}, modelDead: {}, modelOverload: {}, buckets: {} };
    try {
        var raw = localStorage.getItem(LLM_STATE_KEY);
        if (!raw) return state;
        var parsed = JSON.parse(String(raw));
        if (!parsed || typeof parsed !== "object") return state;
        if (typeof parsed.cursor === "number" && parsed.cursor >= 0) state.cursor = parsed.cursor;
        if (typeof parsed.dsCursor === "number" && parsed.dsCursor >= 0) state.dsCursor = parsed.dsCursor;
        if (parsed.cursorByModel && typeof parsed.cursorByModel === "object") {
            for (var cm in parsed.cursorByModel) {
                if (parsed.cursorByModel.hasOwnProperty(cm) && typeof parsed.cursorByModel[cm] === "number" && parsed.cursorByModel[cm] >= 0) {
                    state.cursorByModel[cm] = parsed.cursorByModel[cm];
                }
            }
        }
        if (parsed.stickyByBook && typeof parsed.stickyByBook === "object") state.stickyByBook = parsed.stickyByBook;
        if (parsed.authDead && typeof parsed.authDead === "object") {
            for (var fp in parsed.authDead) {
                if (parsed.authDead.hasOwnProperty(fp) && Number(parsed.authDead[fp]) > now) {
                    state.authDead[fp] = Number(parsed.authDead[fp]);
                }
            }
        }
        if (parsed.dsAuthDead && typeof parsed.dsAuthDead === "object") {
            for (var dfp in parsed.dsAuthDead) {
                if (parsed.dsAuthDead.hasOwnProperty(dfp) && Number(parsed.dsAuthDead[dfp]) > now) {
                    state.dsAuthDead[dfp] = Number(parsed.dsAuthDead[dfp]);
                }
            }
        }
        if (parsed.modelDead && typeof parsed.modelDead === "object") {
            for (var dm in parsed.modelDead) {
                if (parsed.modelDead.hasOwnProperty(dm) && Number(parsed.modelDead[dm]) > now) {
                    state.modelDead[dm] = Number(parsed.modelDead[dm]);
                }
            }
        }
        if (parsed.modelOverload && typeof parsed.modelOverload === "object") {
            for (var om in parsed.modelOverload) {
                if (!parsed.modelOverload.hasOwnProperty(om)) continue;
                var ov = parsed.modelOverload[om];
                if (!ov || typeof ov !== "object") continue;
                var ovUntil = Number(ov.until || 0) > now ? Number(ov.until) : 0;
                var ovStreakAt = Number(ov.streakAt || 0);
                var ovStreak = (Number(ov.streak || 0) > 0 && (now - ovStreakAt) < LLM_STREAK_TTL_MS) ? Number(ov.streak) : 0;
                if (ovUntil > 0 || ovStreak > 0) {
                    state.modelOverload[om] = {
                        streak: ovStreak,
                        streakAt: ovStreak > 0 ? ovStreakAt : 0,
                        until: ovUntil,
                        reason: ov.reason ? String(ov.reason) : ""
                    };
                }
            }
        }
        if (parsed.buckets && typeof parsed.buckets === "object") {
            for (var bKey in parsed.buckets) {
                if (!parsed.buckets.hasOwnProperty(bKey)) continue;
                var b = parsed.buckets[bKey];
                if (!b || typeof b !== "object") continue;
                var recent = [];
                if (Array.isArray(b.ts)) {
                    for (var i = 0; i < b.ts.length; i++) {
                        if (now - Number(b.ts[i]) < 60000) recent.push(Number(b.ts[i]));
                    }
                }
                var coolUntil = b.coolUntil && Number(b.coolUntil) > now ? Number(b.coolUntil) : 0;
                var rpmStreakAt = Number(b.rpmStreakAt || 0);
                var rpmStreak = (Number(b.rpmStreak || 0) > 0 && (now - rpmStreakAt) < LLM_STREAK_TTL_MS) ? Number(b.rpmStreak) : 0;
                if (recent.length > 0 || coolUntil > 0 || rpmStreak > 0) {
                    state.buckets[bKey] = {
                        ts: recent,
                        lastAt: recent.length > 0 ? recent[recent.length - 1] : (Number(b.lastAt) || 0),
                        coolUntil: coolUntil,
                        coolReason: coolUntil > 0 ? String(b.coolReason || "") : "",
                        rpmStreak: rpmStreak,
                        rpmStreakAt: rpmStreak > 0 ? rpmStreakAt : 0
                    };
                }
            }
        }
    } catch (e) {}
    return state;
}

function llmSaveState(state) {
    try {
        var now = new Date().getTime();
        var compact = { cursor: state.cursor || 0, dsCursor: state.dsCursor || 0, cursorByModel: {}, stickyByBook: {}, authDead: {}, dsAuthDead: {}, modelDead: {}, modelOverload: {}, buckets: {} };
        if (state.cursorByModel && typeof state.cursorByModel === "object") {
            for (var cm in state.cursorByModel) {
                if (state.cursorByModel.hasOwnProperty(cm) && typeof state.cursorByModel[cm] === "number" && state.cursorByModel[cm] >= 0) {
                    compact.cursorByModel[cm] = state.cursorByModel[cm];
                }
            }
        }
        var bookKeys = [];
        for (var bk in state.stickyByBook) {
            if (state.stickyByBook.hasOwnProperty(bk)) bookKeys.push(bk);
        }
        var startBk = Math.max(0, bookKeys.length - 50);
        for (var i = startBk; i < bookKeys.length; i++) {
            compact.stickyByBook[bookKeys[i]] = state.stickyByBook[bookKeys[i]];
        }
        for (var fp in state.authDead) {
            if (state.authDead.hasOwnProperty(fp) && Number(state.authDead[fp]) > now) {
                compact.authDead[fp] = Number(state.authDead[fp]);
            }
        }
        if (state.dsAuthDead) {
            for (var dfp in state.dsAuthDead) {
                if (state.dsAuthDead.hasOwnProperty(dfp) && Number(state.dsAuthDead[dfp]) > now) {
                    compact.dsAuthDead[dfp] = Number(state.dsAuthDead[dfp]);
                }
            }
        }
        if (state.modelDead) {
            for (var dm in state.modelDead) {
                if (state.modelDead.hasOwnProperty(dm) && Number(state.modelDead[dm]) > now) {
                    compact.modelDead[dm] = Number(state.modelDead[dm]);
                }
            }
        }
        if (state.modelOverload) {
            for (var om in state.modelOverload) {
                if (!state.modelOverload.hasOwnProperty(om)) continue;
                var ov = state.modelOverload[om];
                if (!ov) continue;
                var ovUntil = Number(ov.until || 0) > now ? Number(ov.until) : 0;
                var ovStreakAt = Number(ov.streakAt || 0);
                var ovStreak = (Number(ov.streak || 0) > 0 && (now - ovStreakAt) < LLM_STREAK_TTL_MS) ? Number(ov.streak) : 0;
                if (ovUntil > 0 || ovStreak > 0) {
                    compact.modelOverload[om] = {
                        streak: ovStreak,
                        streakAt: ovStreak > 0 ? ovStreakAt : 0,
                        until: ovUntil,
                        reason: ov.reason ? String(ov.reason) : ""
                    };
                }
            }
        }
        for (var bKey in state.buckets) {
            if (!state.buckets.hasOwnProperty(bKey)) continue;
            var b = state.buckets[bKey];
            if (!b) continue;
            var recent = [];
            if (Array.isArray(b.ts)) {
                for (var t = Math.max(0, b.ts.length - 20); t < b.ts.length; t++) {
                    if (now - Number(b.ts[t]) < 60000) recent.push(Number(b.ts[t]));
                }
            }
            var coolUntil = b.coolUntil && Number(b.coolUntil) > now ? Number(b.coolUntil) : 0;
            var rpmStreakAt = Number(b.rpmStreakAt || 0);
            var rpmStreak = (Number(b.rpmStreak || 0) > 0 && (now - rpmStreakAt) < LLM_STREAK_TTL_MS) ? Number(b.rpmStreak) : 0;
            if (recent.length > 0 || coolUntil > 0 || rpmStreak > 0) {
                compact.buckets[bKey] = {
                    ts: recent,
                    lastAt: recent.length > 0 ? recent[recent.length - 1] : (Number(b.lastAt) || 0),
                    coolUntil: coolUntil,
                    coolReason: coolUntil > 0 ? String(b.coolReason || "") : "",
                    rpmStreak: rpmStreak,
                    rpmStreakAt: rpmStreak > 0 ? rpmStreakAt : 0
                };
            }
        }
        localStorage.setItem(LLM_STATE_KEY, JSON.stringify(compact));
    } catch (e) {}
}

function llmResetKeyState(clearLogs) {
    try {
        var keepCursor = 0;
        try {
            var raw = localStorage.getItem(LLM_STATE_KEY);
            if (raw) {
                var parsed = JSON.parse(String(raw));
                if (parsed && typeof parsed.cursor === "number" && parsed.cursor >= 0) {
                    keepCursor = parsed.cursor;
                }
            }
        } catch (eRead) {}
        if (clearLogs) {
            localStorage.removeItem(LLM_STATE_KEY);
            localStorage.removeItem(LLM_ERROR_LOG_KEY);
        } else {
            localStorage.setItem(LLM_STATE_KEY, JSON.stringify({
                cursor: keepCursor,
                dsCursor: 0,
                cursorByModel: {},
                stickyByBook: {},
                authDead: {},
                dsAuthDead: {},
                modelDead: {},
                modelOverload: {},
                buckets: {}
            }));
        }
    } catch (e) {}
}

function llmRecordError(stage, detail) {
    try {
        var list = llmLoadRecentErrors();
        var msg = String(detail || "").replace(/[\r\n\t]+/g, " ").trim();
        if (msg.length > 180) msg = msg.substring(0, 180) + "...";
        list.push({
            at: new Date().getTime(),
            stage: String(stage || "ERROR"),
            detail: msg
        });
        if (list.length > LLM_MAX_ERROR_LOG) {
            list = list.slice(list.length - LLM_MAX_ERROR_LOG);
        }
        localStorage.setItem(LLM_ERROR_LOG_KEY, JSON.stringify(list));
        var st = String(stage || "");
        if (st === "RESCUE" || st === "PRONOUN_FIX" || st === "TRUNC_FIX") {
            var usage = llmLoadDailyUsage();
            if (!usage.events) usage.events = {};
            usage.events[st] = Number(usage.events[st] || 0) + 1;
            localStorage.setItem(LLM_DAILY_USAGE_KEY, JSON.stringify(usage));
        }
    } catch (e) {}
}

function llmLoadRecentErrors() {
    try {
        var raw = localStorage.getItem(LLM_ERROR_LOG_KEY);
        if (!raw) return [];
        var parsed = JSON.parse(String(raw));
        return Array.isArray(parsed) ? parsed : [];
    } catch (e) {
        return [];
    }
}

function llmBucketKey(fp, apiModel) {
    return fp + "::" + String(apiModel || LLM_DEFAULT_MODEL);
}

function llmModelLimits(apiModel) {
    var info = LLM_MODEL_INFO[apiModel];
    if (info) return { safeRpm: info.safeRpm, minIntervalMs: info.minIntervalMs };
    return { safeRpm: 5, minIntervalMs: 12000 };
}

function llmBuildKeyPlan(apiKeys, apiModel, bookId, state, now) {
    var total = apiKeys.length;
    var stickyMode = !llmReadBoolConfig("sequential_key_order", true);
    var limits = llmModelLimits(apiModel);
    var bookSlot = bookId || "_global";

    var ready = [];
    var paced = [];
    var cooling = [];

    for (var idx = 0; idx < total; idx++) {
        var fp = llmKeyFingerprint(apiKeys[idx]);
        var bKey = llmBucketKey(fp, apiModel);
        var bucket = state.buckets[bKey] || { ts: [], lastAt: 0, coolUntil: 0, coolReason: "" };

        var deadUntil = state.authDead[fp] || 0;
        var coolUntil = Math.max(deadUntil, bucket.coolUntil || 0);
        if (coolUntil > now) {
            cooling.push({
                index: idx,
                fp: fp,
                bKey: bKey,
                until: coolUntil,
                reason: deadUntil >= (bucket.coolUntil || 0) ? "auth" : (bucket.coolReason || "cooldown")
            });
            continue;
        }

        var rpmCount = bucket.ts.length;
        var sinceLast = bucket.lastAt ? (now - bucket.lastAt) : 999999999;
        var item = {
            index: idx,
            fp: fp,
            bKey: bKey,
            rpmCount: rpmCount,
            lastAt: bucket.lastAt || 0,
            sinceLast: sinceLast,
            jitter: Math.random()
        };

        if (rpmCount < limits.safeRpm && sinceLast >= limits.minIntervalMs) {
            ready.push(item);
        } else {
            paced.push(item);
        }
    }

    var queue = [];
    if (stickyMode) {
        var preferredFp = state.stickyByBook[bookSlot] || "";
        var stickyReadyIndex = -1;
        for (var r = 0; r < ready.length; r++) {
            if (ready[r].fp === preferredFp) {
                stickyReadyIndex = r;
                break;
            }
        }
        if (stickyReadyIndex >= 0) {
            queue.push(ready[stickyReadyIndex]);
            ready.splice(stickyReadyIndex, 1);
        }
        ready.sort(function (a, b) {
            if (a.rpmCount !== b.rpmCount) return a.rpmCount - b.rpmCount;
            if (Math.abs(a.lastAt - b.lastAt) > 2000) return a.lastAt - b.lastAt;
            return a.jitter - b.jitter;
        });
        for (var r2 = 0; r2 < ready.length; r2++) queue.push(ready[r2]);

        paced.sort(function (a, b) {
            if (a.rpmCount !== b.rpmCount) return a.rpmCount - b.rpmCount;
            if (Math.abs(a.lastAt - b.lastAt) > 2000) return a.lastAt - b.lastAt;
            return a.jitter - b.jitter;
        });
        for (var p = 0; p < paced.length; p++) queue.push(paced[p]);
    } else {
        var rawCur = (state.cursorByModel && typeof state.cursorByModel[apiModel] === "number")
            ? state.cursorByModel[apiModel]
            : (apiModel === "gemini-3.1-flash-lite"
                ? ((state.cursor || 0) + Math.max(1, Math.floor(total / 2)))
                : (state.cursor || 0));
        var startIndex = rawCur % total;
        var readyMap = {};
        var pacedMap = {};
        for (var a1 = 0; a1 < ready.length; a1++) readyMap[ready[a1].index] = ready[a1];
        for (var a2 = 0; a2 < paced.length; a2++) pacedMap[paced[a2].index] = paced[a2];
        for (var offset1 = 0; offset1 < total; offset1++) {
            var rrIdx1 = (startIndex + offset1) % total;
            if (readyMap[rrIdx1]) queue.push(readyMap[rrIdx1]);
        }
        for (var offset2 = 0; offset2 < total; offset2++) {
            var rrIdx2 = (startIndex + offset2) % total;
            if (pacedMap[rrIdx2]) queue.push(pacedMap[rrIdx2]);
        }
    }

    if (queue.length > 0) {
        return { queue: queue, allCooling: false, allRpdOrAuth: false, soonestWaitSec: 0 };
    }

    cooling.sort(function (a, b) { return a.until - b.until; });
    var allLongLocked = true;
    for (var c = 0; c < cooling.length; c++) {
        if (cooling[c].reason !== "rpd" && cooling[c].reason !== "auth" && cooling[c].reason !== "limit_zero") {
            allLongLocked = false;
            break;
        }
    }
    var soonest = cooling[0];
    var waitSec = Math.max(1, Math.ceil((soonest.until - now) / 1000));
    return {
        queue: [soonest],
        allCooling: true,
        allRpdOrAuth: allLongLocked,
        soonestWaitSec: waitSec
    };
}

function llmParseRetryDelayMs(response, rawText, defaultMs) {
    try {
        var retryAfter = "";
        if (response && typeof response.header === "function") {
            retryAfter = response.header("retry-after") || response.header("Retry-After") || "";
        }
        if (!retryAfter && response && response.headers) {
            retryAfter = (typeof response.headers.get === "function") ? (response.headers.get("retry-after") || response.headers.get("Retry-After")) : (response.headers["retry-after"] || response.headers["Retry-After"]);
        }
        if (retryAfter) {
            var secHeader = parseFloat(String(retryAfter));
            if (!isNaN(secHeader) && secHeader > 0) {
                return Math.min(Math.max(Math.round(secHeader * 1000), 5000), 180000);
            }
        }
    } catch (e) {}

    var match = String(rawText || "").match(/retry(?:\s+in|\s+after)?\s+([0-9]+(?:\.[0-9]+)?)\s*s/i);
    if (match) {
        var secBody = parseFloat(match[1]);
        if (!isNaN(secBody) && secBody > 0) {
            return Math.min(Math.max(Math.round(secBody * 1000), 5000), 180000);
        }
    }
    return defaultMs;
}

function llmClassifyError(status, rawText, parsedData, now) {
    var message = "";
    var errStatus = "";
    var detailDump = "";

    if (parsedData && parsedData.error) {
        if (parsedData.error.message) message = String(parsedData.error.message);
        if (parsedData.error.status) errStatus = String(parsedData.error.status);
        if (Array.isArray(parsedData.error.details)) {
            try { detailDump = JSON.stringify(parsedData.error.details); } catch (e) {}
        }
    }

    var combined = (message + " " + errStatus + " " + detailDump + " " + String(rawText || "")).toLowerCase();

    var isKeyAuthError =
        status === 401 ||
        status === 403 ||
        combined.indexOf("api_key_invalid") >= 0 ||
        combined.indexOf("api key not valid") >= 0 ||
        combined.indexOf("api_key_expired") >= 0 ||
        combined.indexOf("api_key_service_blocked") >= 0 ||
        combined.indexOf("permission_denied") >= 0 ||
        combined.indexOf("consumer_suspended") >= 0 ||
        combined.indexOf("reported as leaked") >= 0;

    if (isKeyAuthError) {
        return {
            rotate: true,
            kind: "auth",
            cooldownUntil: now + LLM_COOLDOWN_AUTH_MS,
            message: message || "API key không hợp lệ hoặc bị từ chối quyền truy cập"
        };
    }

    if (status === 429 || combined.indexOf("resource_exhausted") >= 0 || (status === 403 && combined.indexOf("quota") >= 0)) {
        var isLimitZero =
            combined.indexOf("limit: 0") >= 0 ||
            combined.indexOf("\"quotavalue\":\"0\"") >= 0 ||
            combined.indexOf("limit:0") >= 0;
        if (isLimitZero) {
            return {
                rotate: true,
                kind: "limit_zero",
                cooldownUntil: llmNextPacificMidnightMs(now),
                message: message || "Model này không khả dụng trên Free Tier (limit: 0)"
            };
        }

        var isDailyQuota =
            combined.indexOf("generaterequestsperday") >= 0 ||
            combined.indexOf("per day") >= 0 ||
            combined.indexOf("perday") >= 0 ||
            combined.indexOf("rpd") >= 0 ||
            combined.indexOf("daily") >= 0;

        if (isDailyQuota) {
            return {
                rotate: true,
                kind: "rpd",
                cooldownUntil: llmNextPacificMidnightMs(now),
                message: message || "Project đã hết hạn mức ngày (RPD) cho model này (reset 00:00 giờ PT / ~15:00 VN)"
            };
        }

        return {
            rotate: true,
            kind: "rpm",
            cooldownUntil: 0,
            message: message || "Chạm giới hạn tốc độ phút (RPM/TPM)"
        };
    }

    if (status === 404) {
        return {
            rotate: false,
            cascadeModel: true,
            kind: "not_found",
            cooldownUntil: 0,
            message: (message || "Không tìm thấy model") + " (hãy kiểm tra Model hoặc bật tự chuyển model Free Tier)"
        };
    }

    if (status === 400) {
        return {
            rotate: false,
            kind: "bad_request",
            cooldownUntil: 0,
            message: message || "Yêu cầu không hợp lệ (HTTP 400)"
        };
    }

    if (status === 408 || status === 500 || status === 502 || status === 503 || status === 504 || (status >= 520 && status <= 526)) {
        return {
            rotate: true,
            kind: "server",
            cooldownUntil: now + LLM_COOLDOWN_SERVER_MS,
            message: message || "Máy chủ Google đang quá tải tạm thời"
        };
    }

    return {
        rotate: false,
        kind: "other",
        cooldownUntil: 0,
        message: message || ("HTTP " + status)
    };
}

function llmExtractGeminiOutput(data) {
    if (data && data.promptFeedback && data.promptFeedback.blockReason) {
        var blockReason = String(data.promptFeedback.blockReason);
        return {
            text: "",
            finishReason: blockReason,
            error: "Gemini chặn nội dung đầu vào (" + blockReason + ")"
        };
    }

    var candidates = data && Array.isArray(data.candidates) ? data.candidates : [];
    if (candidates.length === 0) {
        return {
            text: "",
            finishReason: "",
            error: "Gemini không trả về kết quả nào (candidates rỗng)"
        };
    }

    var candidate = candidates[0] || {};
    var rawFinish = candidate.finishReason ? String(candidate.finishReason) : "";
    var normalizedFinish = rawFinish === "MAX_TOKENS" ? "max_tokens" : rawFinish;

    var parts = candidate.content && Array.isArray(candidate.content.parts)
        ? candidate.content.parts
        : [];
    var textChunks = [];
    for (var i = 0; i < parts.length; i++) {
        var part = parts[i];
        if (!part || part.thought === true) continue;
        if (typeof part.text === "string" && part.text.length > 0) {
            textChunks.push(part.text);
        }
    }

    var text = llmStripThinkTags(textChunks.join(""));
    var isBlockingFinish = rawFinish === "SAFETY" || rawFinish === "PROHIBITED_CONTENT" ||
        rawFinish === "BLOCKLIST" || rawFinish === "RECITATION" || rawFinish === "SPII";
    if (isBlockingFinish) {
        return {
            text: "",
            finishReason: normalizedFinish,
            error: text
                ? ("Gemini dừng giữa chừng do bộ lọc (" + rawFinish + ")")
                : ("Gemini từ chối trả về bản dịch (" + rawFinish + ")")
        };
    }
    if (!text) {
        if (rawFinish && rawFinish !== "STOP" && rawFinish !== "MAX_TOKENS") {
            return {
                text: "",
                finishReason: normalizedFinish,
                error: "Gemini từ chối trả về bản dịch (" + rawFinish + ")"
            };
        }
        return {
            text: "",
            finishReason: normalizedFinish,
            error: "Gemini trả về nội dung rỗng"
        };
    }

    return { text: text, finishReason: normalizedFinish, error: "" };
}

function llmReportApiKeyStatus(apiKey, status, message) {
    try {
        if (typeof localConfig !== "undefined" && localConfig && typeof localConfig.reportApiKey === "function") {
            localConfig.reportApiKey(String(apiKey || ""), String(status || "ok"), String(message || ""));
        }
    } catch (e) {}
}

function llmGetCandidateModels(requestSpec) {
    var primary = requestSpec && requestSpec._model ? requestSpec._model : LLM_DEFAULT_MODEL;
    var models = [primary];
    if (!llmReadBoolConfig("free_tier_model_cascade", true)) return models;
    if (requestSpec && requestSpec._isCustom) return models;

    var info = LLM_MODEL_INFO[primary];
    if (info && Array.isArray(info.cascade)) {
        for (var i = 0; i < info.cascade.length; i++) {
            if (models.indexOf(info.cascade[i]) === -1) models.push(info.cascade[i]);
        }
    }
    if (requestSpec && requestSpec._options && requestSpec._options.isAux) {
        if (requestSpec._options.auxTier === "smart" && llmReadBoolConfig("use_smart_aux_models", true)) {
            var smartList = [primary];
            for (var sp = 0; sp < LLM_SMART_AUX_POOL.length; sp++) {
                if (smartList.indexOf(LLM_SMART_AUX_POOL[sp]) === -1) smartList.push(LLM_SMART_AUX_POOL[sp]);
            }
            return smartList;
        }
        var liteModels = [];
        for (var j = 0; j < models.length; j++) {
            if (models[j].indexOf("flash-lite") >= 0) liteModels.push(models[j]);
        }
        if (liteModels.length > 0) return liteModels;
    }
    return models;
}

function llmRequest(apiKeys, requestSpec, timeout, deadlineMs) {
    if (!Array.isArray(apiKeys) || apiKeys.length === 0) {
        return { text: "", finishReason: "", error: "Không có Gemini API key khả dụng", keyIndex: -1, modelUsed: "" };
    }

    var now = new Date().getTime();
    var wallCap = now + LLM_MAX_WALL_MS;
    var callCap = timeout ? Math.min(wallCap, now + Math.max(timeout + 10000, 30000)) : wallCap;
    var deadline = (deadlineMs && Number(deadlineMs) > 0)
        ? Math.min(callCap, Number(deadlineMs))
        : callCap;
    var state = llmLoadState(now);
    var bookId = requestSpec && requestSpec._bookId ? requestSpec._bookId : "";
    var bookSlot = bookId || "_global";
    var candidateModels = llmGetCandidateModels(requestSpec);

    var stickyMode = !llmReadBoolConfig("sequential_key_order", true);
    var maxQuotaRotationsPerModel = apiKeys.length;
    var lastError = "";
    var totalNetworkErrors = 0;
    var totalServerErrors = 0;
    var totalAttempts = 0;
    var soonestWaitSec = 0;
    var pendingErrCounts = {};
    var preFetchSaved = false;
    var dirtyRollback = false;
    var isAuxReq = Boolean(requestSpec && requestSpec._options && requestSpec._options.isAux);
    var hasExternalRescue = Boolean(requestSpec && requestSpec._options && requestSpec._options.canRescue);
    var slowTimeoutHits = 0;

    for (var mIdx = 0; mIdx < candidateModels.length; mIdx++) {
        var loopNow = new Date().getTime();
        if (totalAttempts >= LLM_MAX_TOTAL_ATTEMPTS || loopNow >= deadline) break;
        var apiModel = candidateModels[mIdx];
        if (state.modelDead && state.modelDead[apiModel] && Number(state.modelDead[apiModel]) > loopNow) {
            continue;
        }
        // Circuit Breaker: tạm tránh model đang quá tải 503/504/timeout khi còn model dự phòng hoặc có DeepSeek cứu hộ
        var ovInfo = state.modelOverload && state.modelOverload[apiModel] ? state.modelOverload[apiModel] : null;
        if (ovInfo && Number(ovInfo.until || 0) > loopNow && (mIdx < candidateModels.length - 1 || hasExternalRescue)) {
            if (!lastError) lastError = "Gemini [" + apiModel + "] đang tạm tránh do quá tải (Circuit Breaker)";
            continue;
        }
        var plan = llmBuildKeyPlan(apiKeys, apiModel, bookId, state, loopNow);

        // Nếu toàn bộ key của model hiện tại đang cooling và còn model dự phòng (hoặc tất cả key đều 401/403/RPD, hoặc cooling > 5s) -> bỏ qua ngay, không bắn lặp vào key chết/đang cooldown
        if (plan.allCooling && (mIdx < candidateModels.length - 1 || plan.allRpdOrAuth || plan.soonestWaitSec > 5)) {
            if (!soonestWaitSec || plan.soonestWaitSec < soonestWaitSec) soonestWaitSec = plan.soonestWaitSec;
            continue;
        }

        var payloadObj;
        if (mIdx === 0 && requestSpec && requestSpec.payload) {
            payloadObj = requestSpec.payload;
        } else if (requestSpec && requestSpec._userText !== undefined) {
            payloadObj = llmCreatePayloadForModel(
                apiModel,
                LLM_MODEL_INFO[apiModel],
                false,
                requestSpec._systemPrompt,
                requestSpec._userText,
                requestSpec._options
            );
        } else {
            payloadObj = requestSpec;
        }

        var endpoint = llmBuildEndpoint(apiModel);
        var payload = JSON.stringify(payloadObj);
        var queue = plan.queue;
        var modelAttempts = 0;
        var modelServerErrors = 0;
        var modelNetworkErrors = 0;
        var quotaRotations = 0;
        var modelLimitZeroHits = 0;
        var retriedThinking400 = false;

        for (var i = 0; i < queue.length; i++) {
            var remainingMs = deadline - new Date().getTime();
            if (modelAttempts >= LLM_MAX_ATTEMPTS_PER_MODEL || totalAttempts >= LLM_MAX_TOTAL_ATTEMPTS || remainingMs < 8000) break;
            modelAttempts++;
            totalAttempts++;
            var item = queue[i];
            var keyIndex = item.index;
            var apiKey = apiKeys[keyIndex];
            var reqTime = new Date().getTime();

            // Đánh dấu key đang chạy TRƯỚC khi gọi fetch để chống các luồng song song bốc trùng 1 project
            var bucket = state.buckets[item.bKey] || { ts: [], lastAt: 0, coolUntil: 0, coolReason: "" };
            bucket.ts.push(reqTime);
            bucket.lastAt = reqTime;
            state.buckets[item.bKey] = bucket;
            if (!stickyMode) {
                var nextCur = (keyIndex + 1) % apiKeys.length;
                if (!state.cursorByModel) state.cursorByModel = {};
                state.cursorByModel[apiModel] = nextCur;
                if (!isAuxReq) state.cursor = nextCur;
            }
            if (!preFetchSaved || dirtyRollback) {
                preFetchSaved = true;
                dirtyRollback = false;
                llmSaveState(state);
            }

            var hasFallbackModel = mIdx < candidateModels.length - 1;
            var isLiteModel = apiModel.indexOf("flash-lite") >= 0;
            var isLiteThinking = Boolean(
                isLiteModel &&
                payloadObj && payloadObj.generationConfig && payloadObj.generationConfig.thinkingConfig && (
                    (payloadObj.generationConfig.thinkingConfig.thinkingLevel &&
                        String(payloadObj.generationConfig.thinkingConfig.thinkingLevel).toUpperCase() !== "MINIMAL") ||
                    (payloadObj.generationConfig.thinkingConfig.thinkingBudget !== undefined &&
                        Number(payloadObj.generationConfig.thinkingConfig.thinkingBudget) > 0)
                )
            );
            var capLimit = isLiteModel ? (isLiteThinking ? 34000 : 24000) : (hasFallbackModel ? 36000 : 42000);
            var perAttemptCap = (hasFallbackModel || hasExternalRescue) ? Math.min(timeout || 40000, capLimit) : (timeout || 50000);
            var gemFetchOpts = {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "x-goog-api-key": apiKey
                },
                body: payload,
                timeout: Math.min(perAttemptCap, remainingMs)
            };
            var tx = llmFetchTransport(endpoint, gemFetchOpts, false);
            if (!tx.isolated && !tx.error && !tx.isOk && (tx.status === 504 || tx.status === 0) && !tx.rawText && tx.respSec <= 1 && llmCanUseIsolatedFetch()) {
                tx = llmFetchTransport(endpoint, gemFetchOpts, true);
            }
            if (tx.error) {
                var catchTime = tx.respTime;
                if (bucket.ts.length > 0 && bucket.ts[bucket.ts.length - 1] === reqTime) {
                    bucket.ts.pop();
                    bucket.lastAt = bucket.ts.length > 0 ? bucket.ts[bucket.ts.length - 1] : 0;
                    dirtyRollback = true;
                }
                if (state.stickyByBook[bookSlot] === item.fp) delete state.stickyByBook[bookSlot];
                modelNetworkErrors++;
                totalNetworkErrors++;
                lastError = "Gemini [" + apiModel + "] lỗi kết nối/timeout (key #" + (keyIndex + 1) + "): " + tx.error;
                if ((catchTime - reqTime) >= 18000) {
                    slowTimeoutHits++;
                    bucket.coolUntil = catchTime + 60000;
                    bucket.coolReason = "timeout";
                    if (!state.modelOverload) state.modelOverload = {};
                    var curOvCatch = state.modelOverload[apiModel] || { streak: 0, streakAt: 0, until: 0 };
                    if (curOvCatch.streakAt && (catchTime - Number(curOvCatch.streakAt)) >= LLM_STREAK_TTL_MS) {
                        curOvCatch.streak = 0;
                    }
                    curOvCatch.streak = Number(curOvCatch.streak || 0) + 1;
                    curOvCatch.streakAt = catchTime;
                    if (curOvCatch.streak >= 2 || (!isLiteModel && (catchTime - reqTime) >= 25000)) {
                        curOvCatch.until = catchTime + (isLiteModel ? LLM_COOLDOWN_LITE_OVERLOAD_MS : LLM_COOLDOWN_MODEL_OVERLOAD_MS);
                    }
                    state.modelOverload[apiModel] = curOvCatch;
                    llmSaveState(state);
                    if (hasExternalRescue && slowTimeoutHits >= 2) {
                        llmFlushDailyUsageErrors(pendingErrCounts, catchTime);
                        return { text: "", finishReason: "", error: lastError, keyIndex: -1, modelUsed: apiModel };
                    }
                    if (hasFallbackModel && (deadline - catchTime) >= 15000) {
                        if (apiModel.indexOf("flash-lite") < 0) {
                            for (var cfIdx = mIdx + 1; cfIdx < candidateModels.length; cfIdx++) {
                                if (candidateModels[cfIdx].indexOf("flash-lite") >= 0) {
                                    mIdx = cfIdx - 1;
                                    break;
                                }
                            }
                        }
                        break;
                    }
                }
                if (modelNetworkErrors >= LLM_MAX_NETWORK_RETRIES || totalNetworkErrors >= LLM_MAX_TOTAL_NETWORK_RETRIES) {
                    llmSaveState(state);
                    if (hasFallbackModel && totalNetworkErrors < LLM_MAX_TOTAL_NETWORK_RETRIES && (deadline - catchTime) >= 15000) break;
                    llmFlushDailyUsageErrors(pendingErrCounts, catchTime);
                    return { text: "", finishReason: "", error: lastError, keyIndex: -1, modelUsed: apiModel };
                }
                continue;
            }
            if (!tx.response) {
                lastError = "Gemini [" + apiModel + "] phản hồi rỗng từ fetch (key #" + (keyIndex + 1) + ")";
                continue;
            }

            var response = tx.response;
            var isOk = tx.isOk;
            var statusCode = tx.status;
            var rawText = tx.rawText;
            var respTime = tx.respTime;

            var data = null;
            try { data = rawText ? JSON.parse(rawText) : null; } catch (eParse) {}

            if (!isOk) {
                var effStatus = statusCode || 504;
                pendingErrCounts[apiModel] = (pendingErrCounts[apiModel] || 0) + 1;
                var errInfo = llmClassifyError(effStatus, rawText, data, respTime);
                var gemRespSec = tx.respSec;
                lastError = "Gemini [" + apiModel + "] HTTP " + statusCode + " (" + gemRespSec + "s, key #" + (keyIndex + 1) + "): " + errInfo.message;

                if (errInfo.kind === "auth" || errInfo.kind === "server" || errInfo.kind === "not_found") {
                    if (bucket.ts.length > 0 && bucket.ts[bucket.ts.length - 1] === reqTime) {
                        bucket.ts.pop();
                        bucket.lastAt = bucket.ts.length > 0 ? bucket.ts[bucket.ts.length - 1] : 0;
                        dirtyRollback = true;
                    }
                }

                if (errInfo.kind === "auth") {
                    state.authDead[item.fp] = errInfo.cooldownUntil;
                    if (state.stickyByBook[bookSlot] === item.fp) delete state.stickyByBook[bookSlot];
                    llmReportApiKeyStatus(apiKey, "invalid", errInfo.message);
                    // Không đốt lượt thử vào key chết 401/403 để nhảy thẳng sang key sống tiếp theo
                    if (modelAttempts > 0) modelAttempts--;
                    if (totalAttempts > 0) totalAttempts--;
                    llmSaveState(state);
                } else if (errInfo.kind === "rpm") {
                    var wasCoolingBeforeReq = Number(bucket.coolUntil || 0) > reqTime;
                    if (bucket.rpmStreakAt && (respTime - Number(bucket.rpmStreakAt)) >= LLM_STREAK_TTL_MS) {
                        bucket.rpmStreak = 0;
                    }
                    if (!wasCoolingBeforeReq) {
                        bucket.rpmStreak = Number(bucket.rpmStreak || 0) + 1;
                        bucket.rpmStreakAt = respTime;
                    }
                    if (!wasCoolingBeforeReq && bucket.rpmStreak >= 2) {
                        bucket.coolUntil = llmNextPacificMidnightMs(respTime);
                        bucket.coolReason = "rpd";
                        bucket.rpmStreak = 0;
                        bucket.rpmStreakAt = 0;
                        llmReportApiKeyStatus(apiKey, "quota", "RPM->RPD");
                    } else {
                        bucket.coolUntil = respTime + llmParseRetryDelayMs(response, rawText, LLM_COOLDOWN_RPM_MS);
                        bucket.coolReason = "rpm";
                    }
                    if ((respTime - reqTime) < 8000 && quotaRotations < maxQuotaRotationsPerModel) {
                        quotaRotations++;
                        if (modelAttempts > 0) modelAttempts--;
                        if (totalAttempts > 0) totalAttempts--;
                    }
                    if (quotaRotations % 10 === 1) llmSaveState(state);
                } else if (errInfo.kind === "rpd" || errInfo.kind === "limit_zero") {
                    bucket.coolUntil = errInfo.cooldownUntil;
                    bucket.coolReason = errInfo.kind;
                    if (errInfo.kind === "rpd") llmReportApiKeyStatus(apiKey, "quota", errInfo.message);
                    if (errInfo.kind === "limit_zero") {
                        modelLimitZeroHits++;
                        if (modelLimitZeroHits >= 3 && mIdx < candidateModels.length - 1) {
                            llmSaveState(state);
                            break;
                        }
                    }
                    if ((respTime - reqTime) < 8000 && quotaRotations < maxQuotaRotationsPerModel) {
                        quotaRotations++;
                        if (modelAttempts > 0) modelAttempts--;
                        if (totalAttempts > 0) totalAttempts--;
                    }
                    if (quotaRotations % 10 === 1) llmSaveState(state);
                } else if (errInfo.cooldownUntil > 0) {
                    bucket.coolUntil = errInfo.cooldownUntil;
                    bucket.coolReason = errInfo.kind;
                }

                if (errInfo.kind === "not_found") {
                    if (!state.modelDead) state.modelDead = {};
                    state.modelDead[apiModel] = respTime + LLM_COOLDOWN_MODEL_DEAD_MS;
                    llmSaveState(state);
                }

                if (errInfo.kind === "server") {
                    modelServerErrors++;
                    totalServerErrors++;
                    var leftMs = deadline - respTime;
                    if (state.stickyByBook[bookSlot] === item.fp) {
                        delete state.stickyByBook[bookSlot];
                    }
                    // HTTP 504/408/0: bật circuit breaker 10 phút; nếu đang ở model chậm -> nhảy thẳng sang flash-lite hoặc bàn giao DeepSeek
                    if (statusCode === 504 || statusCode === 408 || statusCode === 0) {
                        slowTimeoutHits++;
                        bucket.coolUntil = respTime + 60000;
                        bucket.coolReason = "timeout";
                        if (!state.modelOverload) state.modelOverload = {};
                        var curOv = state.modelOverload[apiModel] || { streak: 0, streakAt: 0, until: 0 };
                        if (curOv.streakAt && (respTime - Number(curOv.streakAt)) >= LLM_STREAK_TTL_MS) {
                            curOv.streak = 0;
                        }
                        curOv.streak = Number(curOv.streak || 0) + 1;
                        curOv.streakAt = respTime;
                        if (curOv.streak >= 2) {
                            curOv.until = respTime + (isLiteModel ? LLM_COOLDOWN_LITE_OVERLOAD_MS : LLM_COOLDOWN_MODEL_OVERLOAD_MS);
                            curOv.reason = "504";
                        }
                        state.modelOverload[apiModel] = curOv;
                        llmSaveState(state);
                        if (hasExternalRescue && slowTimeoutHits >= 2) {
                            llmFlushDailyUsageErrors(pendingErrCounts, respTime);
                            return { text: "", finishReason: "", error: lastError, keyIndex: keyIndex, modelUsed: apiModel };
                        }
                        if (hasFallbackModel && leftMs >= 12000 && totalServerErrors < LLM_MAX_TOTAL_SERVER_RETRIES) {
                            if (apiModel.indexOf("flash-lite") < 0) {
                                for (var fIdx = mIdx + 1; fIdx < candidateModels.length; fIdx++) {
                                    if (candidateModels[fIdx].indexOf("flash-lite") >= 0) {
                                        mIdx = fIdx - 1;
                                        break;
                                    }
                                }
                            }
                            break;
                        }
                        if (!hasFallbackModel && modelServerErrors < LLM_MAX_SERVER_RETRIES && leftMs >= 12000) {
                            continue;
                        }
                        llmFlushDailyUsageErrors(pendingErrCounts, respTime);
                        return { text: "", finishReason: "", error: lastError, keyIndex: keyIndex, modelUsed: apiModel };
                    }
                    if (modelServerErrors >= LLM_MAX_SERVER_RETRIES) {
                        if (!state.modelOverload) state.modelOverload = {};
                        state.modelOverload[apiModel] = {
                            streak: 2,
                            streakAt: respTime,
                            until: respTime + (isLiteModel ? LLM_COOLDOWN_LITE_OVERLOAD_MS : LLM_COOLDOWN_MODEL_503_MS),
                            reason: String(statusCode || 503)
                        };
                        llmSaveState(state);
                        if (mIdx < candidateModels.length - 1 && totalServerErrors < LLM_MAX_TOTAL_SERVER_RETRIES) {
                            if (!isLiteModel) {
                                var hasOtherHeavyOv = false;
                                for (var ovK in state.modelOverload) {
                                    if (!state.modelOverload.hasOwnProperty(ovK) || ovK === apiModel || ovK.indexOf("flash-lite") >= 0) continue;
                                    if (state.modelOverload[ovK] && Number(state.modelOverload[ovK].until || 0) > respTime) {
                                        hasOtherHeavyOv = true;
                                        break;
                                    }
                                }
                                if (hasOtherHeavyOv) {
                                    for (var fIdx503 = mIdx + 1; fIdx503 < candidateModels.length; fIdx503++) {
                                        if (candidateModels[fIdx503].indexOf("flash-lite") >= 0) {
                                            mIdx = fIdx503 - 1;
                                            break;
                                        }
                                    }
                                }
                            }
                            break; // Trượt sang model dự phòng khi model hiện tại quá tải 500/502/503
                        }
                        llmFlushDailyUsageErrors(pendingErrCounts, respTime);
                        return { text: "", finishReason: "", error: lastError, keyIndex: keyIndex, modelUsed: apiModel };
                    }
                }

                if (errInfo.kind === "bad_request" && !retriedThinking400 && payloadObj && payloadObj.generationConfig && payloadObj.generationConfig.thinkingConfig) {
                    var low400 = (String(errInfo.message || "") + " " + String(rawText || "")).toLowerCase();
                    if (low400.indexOf("thinking") >= 0 && (low400.indexOf("not supported") >= 0 || low400.indexOf("unsupported") >= 0 || low400.indexOf("invalid") >= 0 || low400.indexOf("unknown") >= 0)) {
                        retriedThinking400 = true;
                        if (payloadObj.generationConfig.thinkingConfig.thinkingLevel === "MINIMAL") {
                            payloadObj.generationConfig.thinkingConfig = { thinkingLevel: "LOW" };
                        } else {
                            delete payloadObj.generationConfig.thinkingConfig;
                        }
                        payload = JSON.stringify(payloadObj);
                        if (bucket.ts.length > 0 && bucket.ts[bucket.ts.length - 1] === reqTime) {
                            bucket.ts.pop();
                            bucket.lastAt = bucket.ts.length > 0 ? bucket.ts[bucket.ts.length - 1] : 0;
                            dirtyRollback = true;
                        }
                        if (modelAttempts > 0) modelAttempts--;
                        if (totalAttempts > 0) totalAttempts--;
                        i--;
                        continue;
                    }
                }

                if (errInfo.cascadeModel && mIdx < candidateModels.length - 1) {
                    break;
                }
                if (errInfo.rotate) continue;

                llmSaveState(state);
                llmFlushDailyUsageErrors(pendingErrCounts, respTime);
                return { text: "", finishReason: "", error: lastError, keyIndex: keyIndex, modelUsed: apiModel };
            }

            if (!data) {
                lastError = "Gemini [" + apiModel + "] trả về JSON không hợp lệ (key #" + (keyIndex + 1) + ")";
                modelServerErrors++;
                totalServerErrors++;
                if (modelServerErrors < LLM_MAX_SERVER_RETRIES) continue;
                llmSaveState(state);
                if (mIdx < candidateModels.length - 1 && totalServerErrors < LLM_MAX_TOTAL_SERVER_RETRIES) {
                    break;
                }
                llmFlushDailyUsageErrors(pendingErrCounts, respTime);
                return { text: "", finishReason: "", error: lastError, keyIndex: keyIndex, modelUsed: apiModel };
            }

            bucket.coolUntil = 0;
            bucket.coolReason = "";
            bucket.rpmStreak = 0;
            bucket.rpmStreakAt = 0;
            delete state.authDead[item.fp];
            if (state.modelOverload && state.modelOverload[apiModel]) {
                delete state.modelOverload[apiModel];
            }
            state.stickyByBook[bookSlot] = item.fp;
            if (state.modelOverload && state.modelOverload[apiModel]) {
                delete state.modelOverload[apiModel];
            }
            llmSaveState(state);
            llmFlushDailyUsageErrors(pendingErrCounts, respTime);
            var parsed = llmExtractGeminiOutput(data);
            llmRecordDailyUsage(apiModel, !parsed.error, respTime);
            if (!parsed.error) llmReportApiKeyStatus(apiKey, "ok", "");

            return {
                text: parsed.text,
                finishReason: parsed.finishReason,
                error: parsed.error,
                keyIndex: keyIndex,
                modelUsed: apiModel
            };
        }
    }

    llmSaveState(state);
    llmFlushDailyUsageErrors(pendingErrCounts, new Date().getTime());
    return {
        text: "",
        finishReason: "",
        error: lastError || (soonestWaitSec
            ? "Toàn bộ API key & model Gemini Free Tier đang chạm hạn mức (sớm nhất mở lại sau ~" + soonestWaitSec + "s)."
            : "Không có Gemini API key khả dụng"),
        keyIndex: -1,
        modelUsed: ""
    };
}
