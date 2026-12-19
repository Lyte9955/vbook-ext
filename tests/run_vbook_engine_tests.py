#!/usr/bin/env python3
"""
Dual verification suite for vBook Gemini + DeepSeek Hybrid extension:
  1. Strict ES5 / Mozilla Rhino static syntax & API audit (always runs).
  2. Real vBook 1.3.7 QuickJS-ng runtime execution via vBook's bundled
     jvm.dll + desktopApp.jar + kitejs_quickjs.dll + real core.js
     (auto-runs when vBook Desktop is accessible on the host).
"""
import argparse
import ctypes
import json
import os
import re
import sys
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC_DIR = os.path.join(ROOT, "gemini-deepseek-hybrid", "src")
DEFAULT_VBOOK_HOME = os.environ.get("VBOOK_HOME", r"C:\Program Files\start-menu-group\vBook")


# ---------------------------------------------------------------------------
# 1. Strict ES5 / Mozilla Rhino Static Audit
# ---------------------------------------------------------------------------

def strip_js_comments_and_strings(source):
    """Replace JS comments, strings, and regex literals with spaces while preserving line numbers."""
    out = []
    i = 0
    n = len(source)
    # Track simple token context to distinguish division '/' from regex '/.../'
    prev_sig = ""
    while i < n:
        ch = source[i]
        nxt = source[i + 1] if i + 1 < n else ""

        # Line comment
        if ch == "/" and nxt == "/":
            out.append("  ")
            i += 2
            while i < n and source[i] != "\n":
                out.append(" ")
                i += 1
            continue

        # Block comment
        if ch == "/" and nxt == "*":
            out.append("  ")
            i += 2
            while i < n:
                if source[i] == "*" and i + 1 < n and source[i + 1] == "/":
                    out.append("  ")
                    i += 2
                    break
                out.append("\n" if source[i] == "\n" else " ")
                i += 1
            continue

        # Single or double quoted string
        if ch in ("'", '"'):
            quote = ch
            out.append(" ")
            i += 1
            while i < n:
                c = source[i]
                if c == "\\":
                    out.append("  ")
                    i += 2
                    continue
                if c == quote:
                    out.append(" ")
                    i += 1
                    break
                out.append("\n" if c == "\n" else " ")
                i += 1
            prev_sig = ")"
            continue

        # Backtick template literal -> keep backtick so audit flags it!
        if ch == "`":
            out.append("`")
            i += 1
            continue

        # Regex literal heuristic (after operator/punctuation/keyword, not identifier/number/')'/']')
        if ch == "/" and prev_sig not in ("IDENT", ")", "]"):
            # Scan regex literal on single line
            j = i + 1
            in_class = False
            closed = False
            while j < n and source[j] != "\n":
                rc = source[j]
                if rc == "\\":
                    j += 2
                    continue
                if rc == "[":
                    in_class = True
                elif rc == "]":
                    in_class = False
                elif rc == "/" and not in_class:
                    closed = True
                    j += 1
                    while j < n and source[j].isalpha():
                        j += 1
                    break
                j += 1
            if closed:
                out.append(" " * (j - i))
                i = j
                prev_sig = ")"
                continue

        out.append(ch)
        if not ch.isspace():
            if ch.isalnum() or ch in ("_", "$"):
                prev_sig = "IDENT"
            else:
                prev_sig = ch
        i += 1
    return "".join(out)


ES5_FORBIDDEN_PATTERNS = [
    ("ES6 `let` declaration", re.compile(r"\blet\s+[A-Za-z_$]")),
    ("ES6 `const` declaration", re.compile(r"\bconst\s+[A-Za-z_$]")),
    ("ES6 arrow function `=>`", re.compile(r"=>")),
    ("ES6 template literal `` ` ``", re.compile(r"`")),
    ("ES2020 optional chaining `?.`", re.compile(r"\?\.")),
    ("ES2020 nullish coalescing `??`", re.compile(r"\?\?")),
    ("ES6 `class` declaration", re.compile(r"\bclass\s+[A-Za-z_$]")),
    ("ES6 `.includes(`", re.compile(r"\.includes\s*\(")),
    ("ES6 `.startsWith(`", re.compile(r"\.startsWith\s*\(")),
    ("ES6 `.endsWith(`", re.compile(r"\.endsWith\s*\(")),
    ("ES2021 `.replaceAll(`", re.compile(r"\.replaceAll\s*\(")),
    ("ES2017 `.padStart(`", re.compile(r"\.padStart\s*\(")),
    ("ES2017 `.padEnd(`", re.compile(r"\.padEnd\s*\(")),
    ("ES2017 `Object.entries(`", re.compile(r"\bObject\.entries\s*\(")),
    ("ES2017 `Object.values(`", re.compile(r"\bObject\.values\s*\(")),
    ("ES6 `Object.assign(`", re.compile(r"\bObject\.assign\s*\(")),
    ("ES5+ `Date.now(` (use new Date().getTime())", re.compile(r"\bDate\.now\s*\(")),
    ("ES6 `.normalize(`", re.compile(r"\.normalize\s*\(")),
    ("ES6 `for (... of ...)` loop", re.compile(r"\bfor\s*\([^;)]*\bof\b[^;)]*\)")),
    ("ES6 spread/rest `...`", re.compile(r"(?:\[|\(|,)\s*\.\.\.[A-Za-z_$]")),
    ("ES6 default parameter `function(a = ...)`", re.compile(r"\bfunction\s*[A-Za-z_$0-9]*\s*\([^)]*=[^)]*\)")),
    ("Unquoted ES3 reserved property key (`default:`/`with:`)", re.compile(r"(?:^|[{,\s])(?:default|with)\s*:")),
]


def run_es5_rhino_audit():
    js_files = sorted(fn for fn in os.listdir(SRC_DIR) if fn.endswith(".js"))
    violations = []
    for fn in js_files:
        path = os.path.join(SRC_DIR, fn)
        with open(path, "r", encoding="utf-8") as f:
            raw = f.read()
        code = strip_js_comments_and_strings(raw)
        for label, pat in ES5_FORBIDDEN_PATTERNS:
            for m in pat.finditer(code):
                line_no = code.count("\n", 0, m.start()) + 1
                violations.append(f"  {fn}:{line_no}: forbidden {label}")
    if violations:
        print("[FAIL] ES5 / Mozilla Rhino compatibility violations found:")
        for v in violations:
            print(v)
        return False
    print(f"[OK] ES5 / Mozilla Rhino strict audit passed for {len(js_files)} JS files (0 violations).")
    return True


# ---------------------------------------------------------------------------
# 2. Real vBook 1.3.7 QuickJS-ng Engine Runtime Tests (via vBook JVM + JNI)
# ---------------------------------------------------------------------------

class JavaVMOption(ctypes.Structure):
    _fields_ = [("optionString", ctypes.c_char_p), ("extraInfo", ctypes.c_void_p)]


class JavaVMInitArgs(ctypes.Structure):
    _fields_ = [
        ("version", ctypes.c_int),
        ("nOptions", ctypes.c_int),
        ("options", ctypes.POINTER(JavaVMOption)),
        ("ignoreUnrecognized", ctypes.c_byte),
    ]


class JValue(ctypes.Union):
    _fields_ = [
        ("z", ctypes.c_ubyte),
        ("b", ctypes.c_byte),
        ("c", ctypes.c_ushort),
        ("s", ctypes.c_short),
        ("i", ctypes.c_int),
        ("j", ctypes.c_longlong),
        ("f", ctypes.c_float),
        ("d", ctypes.c_double),
        ("l", ctypes.c_void_p),
    ]


class VBookQuickJSEngine:
    def __init__(self, vbook_home):
        self.vbook_home = vbook_home
        self.jar_path = os.path.join(vbook_home, "app", "desktopApp.jar")
        self.bin_dir = os.path.join(vbook_home, "runtime", "bin")
        self.jvm_path = os.path.join(self.bin_dir, "server", "jvm.dll")

        # Discover native loader class & read real core.js from desktopApp.jar
        self.loader_cls = None
        self.core_js = None
        with zipfile.ZipFile(self.jar_path, "r") as zf:
            self.core_js = zf.read("composeResources/com.reader.resources/files/core.js").decode("utf-8")
            for name in zf.namelist():
                if name.endswith(".class") and b"kitejs.quickjs.library" in zf.read(name):
                    self.loader_cls = name[:-6].encode("utf-8")
                    break
        if not self.loader_cls:
            raise RuntimeError("Could not locate kitejs native loader class in desktopApp.jar")

        os.add_dll_directory(self.bin_dir)
        os.add_dll_directory(os.path.join(self.bin_dir, "server"))
        jvm_dll = ctypes.CDLL(self.jvm_path)

        opts = (JavaVMOption * 2)()
        opts[0].optionString = ("-Djava.class.path=" + self.jar_path).encode("utf-8")
        opts[1].optionString = b"--enable-native-access=ALL-UNNAMED"
        init_args = JavaVMInitArgs(0x00010008, 2, opts, 1)
        self.jvm = ctypes.c_void_p()
        self.env = ctypes.c_void_p()
        rc = jvm_dll.JNI_CreateJavaVM(ctypes.byref(self.jvm), ctypes.byref(self.env), ctypes.byref(init_args))
        if rc != 0:
            raise RuntimeError(f"JNI_CreateJavaVM failed with rc={rc}")

        vtable = ctypes.cast(self.env, ctypes.POINTER(ctypes.POINTER(ctypes.c_void_p))).contents
        def jfn(idx, restype, *argtypes):
            return ctypes.CFUNCTYPE(restype, *argtypes)(vtable[idx])

        self._FindClass = jfn(6, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_char_p)
        self._ExceptionDescribe = jfn(16, None, ctypes.c_void_p)
        self._ExceptionClear = jfn(17, None, ctypes.c_void_p)
        self._ExceptionCheck = jfn(228, ctypes.c_ubyte, ctypes.c_void_p)
        self._GetStaticMethodID = jfn(113, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_char_p, ctypes.c_char_p)
        self._CallStaticObjectMethodA = jfn(116, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p, ctypes.POINTER(JValue))
        self._CallStaticIntMethodA = jfn(131, ctypes.c_int, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p, ctypes.POINTER(JValue))
        self._CallStaticLongMethodA = jfn(134, ctypes.c_longlong, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p, ctypes.POINTER(JValue))
        self._CallStaticVoidMethodA = jfn(143, None, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p, ctypes.POINTER(JValue))
        self._NewStringUTF = jfn(167, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_char_p)
        self._GetStringUTFChars = jfn(169, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p)
        self._ReleaseStringUTFChars = jfn(170, None, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p)
        self._DeleteLocalRef = jfn(23, None, ctypes.c_void_p, ctypes.c_void_p)

        # Load kitejs_quickjs.dll using vBook's own loader class
        lc = self._FindClass(self.env, self.loader_cls)
        lm = self._GetStaticMethodID(self.env, lc, b"a", b"()V")
        empty = (JValue * 1)()
        self._CallStaticVoidMethodA(self.env, lc, lm, empty)
        self._check_java_exc("native loader")

        self.jn_cls = self._FindClass(self.env, b"io/github/yuroyami/kitejs/quickjs/bridge/JniNatives")
        self._ver_mid = self._GetStaticMethodID(self.env, self.jn_cls, b"version", b"()Ljava/lang/String;")
        self._new_mid = self._GetStaticMethodID(self.env, self.jn_cls, b"newEngine", b"(IDDI)J")
        self._enter_mid = self._GetStaticMethodID(self.env, self.jn_cls, b"enter", b"(J)V")
        self._compile_mid = self._GetStaticMethodID(self.env, self.jn_cls, b"compile", b"(JLjava/lang/String;Ljava/lang/String;)I")
        self._run_mid = self._GetStaticMethodID(self.env, self.jn_cls, b"run", b"(JI)I")
        self._string_mid = self._GetStaticMethodID(self.env, self.jn_cls, b"string", b"(JI)Ljava/lang/String;")
        self._exc_mid = self._GetStaticMethodID(self.env, self.jn_cls, b"exception", b"(J)I")
        self._release_mid = self._GetStaticMethodID(self.env, self.jn_cls, b"release", b"(JI)V")
        self._free_mid = self._GetStaticMethodID(self.env, self.jn_cls, b"free", b"(J)V")

        vstr = self._CallStaticObjectMethodA(self.env, self.jn_cls, self._ver_mid, empty)
        self.version = self._jstr_to_py(vstr)
        self._engine_seq = 0

    def _check_java_exc(self, ctx):
        if self._ExceptionCheck(self.env):
            self._ExceptionDescribe(self.env)
            self._ExceptionClear(self.env)
            raise RuntimeError(f"Java exception during {ctx}")

    def _jstr_to_py(self, jstr):
        if not jstr:
            return ""
        raw_ptr = self._GetStringUTFChars(self.env, jstr, None)
        if not raw_ptr:
            self._DeleteLocalRef(self.env, jstr)
            return ""
        text = ctypes.string_at(raw_ptr).decode("utf-8", "replace")
        self._ReleaseStringUTFChars(self.env, jstr, raw_ptr)
        self._DeleteLocalRef(self.env, jstr)
        return text

    def eval_script(self, js_code, filename="test.js"):
        self._engine_seq += 1
        na = (JValue * 4)()
        na[0].i = self._engine_seq
        na[1].d = 67108864.0  # 64 MB heap
        na[2].d = 2097152.0   # 2 MB stack
        na[3].i = 0
        ptr = self._CallStaticLongMethodA(self.env, self.jn_cls, self._new_mid, na)
        if not ptr:
            raise RuntimeError("newEngine returned null pointer")
        ea = (JValue * 1)()
        ea[0].j = ptr
        try:
            self._CallStaticVoidMethodA(self.env, self.jn_cls, self._enter_mid, ea)

            ca = (JValue * 3)()
            ca[0].j = ptr
            j_code = self._NewStringUTF(self.env, js_code.encode("utf-8"))
            j_name = self._NewStringUTF(self.env, filename.encode("utf-8"))
            ca[1].l = j_code
            ca[2].l = j_name
            handle = self._CallStaticIntMethodA(self.env, self.jn_cls, self._compile_mid, ca)
            self._DeleteLocalRef(self.env, j_code)
            self._DeleteLocalRef(self.env, j_name)
            self._check_java_exc(f"compile({filename})")
            if handle <= 0:
                exc_h = self._CallStaticIntMethodA(self.env, self.jn_cls, self._exc_mid, ea)
                err = self._handle_to_str(ptr, exc_h)
                raise RuntimeError(f"QuickJS compile error in {filename}: {err}")

            ra = (JValue * 2)()
            ra[0].j = ptr
            ra[1].i = handle
            res_h = self._CallStaticIntMethodA(self.env, self.jn_cls, self._run_mid, ra)
            self._check_java_exc(f"run({filename})")
            if res_h <= 0:
                exc_h = self._CallStaticIntMethodA(self.env, self.jn_cls, self._exc_mid, ea)
                err = self._handle_to_str(ptr, exc_h)
                raise RuntimeError(f"QuickJS runtime error in {filename}: {err}")

            return self._handle_to_str(ptr, res_h)
        finally:
            self._CallStaticVoidMethodA(self.env, self.jn_cls, self._free_mid, ea)

    def _handle_to_str(self, ptr, handle):
        if handle <= 0:
            return ""
        sa = (JValue * 2)()
        sa[0].j = ptr
        sa[1].i = handle
        jstr = self._CallStaticObjectMethodA(self.env, self.jn_cls, self._string_mid, sa)
        return self._jstr_to_py(jstr)


def build_vbook_harness(core_js, src_files_map, test_body_js):
    """Build a self-contained JS bundle running vBook 1.3.7's real core.js + mock JSBridge."""
    files_json = json.dumps(src_files_map, ensure_ascii=False)
    return f"""
var __VBOOK_FILES__ = {files_json};
var __MOCK_STORAGE__ = {{}};
var __MOCK_CONFIG__ = {{}};
var __MOCK_DB__ = {{}};
var __MOCK_HTTP_RESPONSES__ = {{}};
var __MOCK_HTTP_SEQ__ = 0;
var __MOCK_FETCH_CALLS__ = [];
var __MOCK_HTTP_HANDLER__ = null;

var JSBridge = {{
    execFunction: function(data) {{
        var cmd = data[0];
        if (cmd === "LocalStorage_get" || cmd === "LocalStorage_getItem") {{
            var k = String(data[1]);
            return Object.prototype.hasOwnProperty.call(__MOCK_STORAGE__, k) ? __MOCK_STORAGE__[k] : null;
        }}
        if (cmd === "LocalStorage_set" || cmd === "LocalStorage_setItem") {{
            __MOCK_STORAGE__[String(data[1])] = String(data[2]);
            return true;
        }}
        if (cmd === "LocalStorage_remove" || cmd === "LocalStorage_removeItem") {{
            delete __MOCK_STORAGE__[String(data[1])];
            return true;
        }}
        if (cmd === "LocalConfig_get" || cmd === "LocalConfig_getItem") {{
            var ck = String(data[1]);
            return Object.prototype.hasOwnProperty.call(__MOCK_CONFIG__, ck) ? __MOCK_CONFIG__[ck] : null;
        }}
        if (cmd === "LocalConfig_reportApiKey") return false;
        if (cmd === "LocalConfig_set") {{
            __MOCK_CONFIG__[String(data[1])] = String(data[2]);
            return true;
        }}
        if (cmd === "LocalConfig_remove") {{
            delete __MOCK_CONFIG__[String(data[1])];
            return true;
        }}
        if (cmd === "LocalDatabase_list") {{
            var tKey = String(data[1] || "") + "::" + String(data[2] || "");
            var tbl = __MOCK_DB__[tKey] || {{}};
            var rows = [];
            for (var dk in tbl) {{
                if (Object.prototype.hasOwnProperty.call(tbl, dk)) rows.push({{ key: dk, value: tbl[dk] }});
            }}
            return JSON.stringify(rows);
        }}
        if (cmd === "LocalDatabase_search") return "[]";
        if (cmd === "LocalDatabase_get") {{
            var tKey = String(data[1] || "") + "::" + String(data[2] || "");
            var tbl = __MOCK_DB__[tKey] || {{}};
            var dk = String(data[3] || "");
            return Object.prototype.hasOwnProperty.call(tbl, dk) ? tbl[dk] : null;
        }}
        if (cmd === "LocalDatabase_count") {{
            var tKey = String(data[1] || "") + "::" + String(data[2] || "");
            return Object.keys(__MOCK_DB__[tKey] || {{}}).length;
        }}
        if (cmd === "LocalDatabase_upsert") {{
            var tKey = String(data[1] || "") + "::" + String(data[2] || "");
            if (!__MOCK_DB__[tKey]) __MOCK_DB__[tKey] = {{}};
            __MOCK_DB__[tKey][String(data[3] || "")] = String(data[4] || "");
            return true;
        }}
        if (cmd === "LocalDatabase_upsertAll") {{
            var tKey = String(data[1] || "") + "::" + String(data[2] || "");
            if (!__MOCK_DB__[tKey]) __MOCK_DB__[tKey] = {{}};
            var items = JSON.parse(String(data[3] || "[]"));
            var cnt = 0;
            if (Array.isArray(items)) {{
                for (var idx = 0; idx < items.length; idx++) {{
                    var it = items[idx];
                    if (it && it.key != null) {{
                        __MOCK_DB__[tKey][String(it.key)] = String(it.value == null ? "" : it.value);
                        cnt++;
                    }}
                }}
            }} else {{
                for (var ik in items) {{
                    if (Object.prototype.hasOwnProperty.call(items, ik)) {{
                        __MOCK_DB__[tKey][ik] = String(items[ik]);
                        cnt++;
                    }}
                }}
            }}
            return cnt;
        }}
        if (cmd === "LocalDatabase_delete") {{
            var tKey = String(data[1] || "") + "::" + String(data[2] || "");
            if (__MOCK_DB__[tKey]) delete __MOCK_DB__[tKey][String(data[3] || "")];
            return true;
        }}
        if (cmd === "LocalDatabase_clear") {{
            var tKey = String(data[1] || "") + "::" + String(data[2] || "");
            __MOCK_DB__[tKey] = {{}};
            return true;
        }}
        if (cmd === "LocalBook_getInfo") return JSON.stringify({{ id: "book-test-1", name: "Test Novel", author: "Author" }});
        if (cmd === "LocalBook_getTableOfContent") return "[]";
        if (cmd === "LocalBook_getChapterContent") return null;
        if (cmd === "LocalBook_getNames" || cmd === "LocalBook_getQtNames" || cmd === "LocalBook_getQtVietPhrases") return "{{}}";
        if (cmd === "LocalBook_addName" || cmd === "LocalBook_addQtName" || cmd === "LocalBook_addQtVietPhrase") return true;
        if (cmd === "Qt_translate") return String(data[1] || "");
        if (cmd === "Common_sleep") return null;
        if (cmd === "Http_fetch") {{
            var url = String(data[1] || "");
            var opts = data[2] ? JSON.parse(String(data[2])) : {{}};
            __MOCK_FETCH_CALLS__.push({{ url: url, opts: opts }});
            var resp = __MOCK_HTTP_HANDLER__ ? __MOCK_HTTP_HANDLER__(url, opts) : {{ ok: true, status: 200, text: "{{}}" }};
            var id = "resp_" + (++__MOCK_HTTP_SEQ__);
            __MOCK_HTTP_RESPONSES__[id] = resp;
            return id;
        }}
        if (cmd === "HttpResponse_ok") return !!(__MOCK_HTTP_RESPONSES__[data[1]] && __MOCK_HTTP_RESPONSES__[data[1]].ok);
        if (cmd === "HttpResponse_status") return (__MOCK_HTTP_RESPONSES__[data[1]] && __MOCK_HTTP_RESPONSES__[data[1]].status) || 0;
        if (cmd === "HttpResponse_statusText") return (__MOCK_HTTP_RESPONSES__[data[1]] && __MOCK_HTTP_RESPONSES__[data[1]].statusText) || "";
        if (cmd === "HttpResponse_text") return (__MOCK_HTTP_RESPONSES__[data[1]] && __MOCK_HTTP_RESPONSES__[data[1]].text) || "";
        if (cmd === "HttpResponse_headers") return "{{}}";
        if (cmd === "HttpResponse_header") return "";
        if (cmd === "Script_execute") {{
            var sc = String(data[1] || "");
            var fnName = String(data[2] || "");
            var arg = data[3];
            var runner = new Function("JSBridge", sc + "\\nreturn " + fnName + "(arguments[1]);");
            return runner(JSBridge, arg);
        }}
        return null;
    }}
}};

var __LOADED_FILES__ = {{}};
function load(name) {{
    if (__LOADED_FILES__[name]) return;
    __LOADED_FILES__[name] = true;
    var code = __VBOOK_FILES__[name];
    if (typeof code !== "string") throw new Error("Missing src file: " + name);
    (0, eval)(code);
}}

{core_js}

(function() {{
try {{
{test_body_js}
}} catch (e) {{
    throw new Error(String(e) + (e && e.stack ? " | " + String(e.stack) : ""));
}}
}})();
"""


def run_vbook_quickjs_tests(vbook_home, require_vbook=False):
    jar_path = os.path.join(vbook_home, "app", "desktopApp.jar")
    jvm_path = os.path.join(vbook_home, "runtime", "bin", "server", "jvm.dll")
    try:
        has_vbook = os.path.isfile(jar_path) and os.path.isfile(jvm_path)
    except OSError:
        has_vbook = False

    if not has_vbook:
        msg = f"[SKIP] vBook Desktop runtime not accessible at {vbook_home} (run outside sandbox or set VBOOK_HOME to enable)."
        if require_vbook:
            print(msg.replace("[SKIP]", "[FAIL]"))
            return False
        print(msg)
        return True

    engine = VBookQuickJSEngine(vbook_home)
    print(f"[INFO] Loaded real vBook 1.3.7 JS engine: {engine.version}")

    js_files = sorted(fn for fn in os.listdir(SRC_DIR) if fn.endswith(".js"))
    src_map = {}
    for fn in js_files:
        with open(os.path.join(SRC_DIR, fn), "r", encoding="utf-8") as f:
            src_map[fn] = f.read()

    # Test 1: Compile every src/*.js individually on real QuickJS-ng
    for fn in js_files:
        res = engine.eval_script(
            f"(function(){{ if (false) {{\n{src_map[fn]}\n}} return 'OK'; }})()",
            filename=fn,
        )
        if res != "OK":
            raise RuntimeError(f"Unexpected compile result for {fn}: {res}")
    print(f"[PASS] QuickJS Test 1: All {len(js_files)} JS files compiled cleanly on {engine.version}.")

    # Test 2: Execute config.js with real vBook 1.3.7 core.js
    cfg_bundle = build_vbook_harness(
        engine.core_js,
        src_map,
        """
        load('config.js');
        var raw = execute();
        var parsed = JSON.parse(raw);
        if (parsed.code !== 0) throw new Error("config.js returned code " + parsed.code);
        var cfg = parsed.data;
        var required = [
            "api_key_lines",
            "main_thinking_level",
            "enable_deepseek",
            "deepseek_api_key_lines",
            "deepseek_context_engine",
            "deepseek_rescue_fallback",
            "qt_polish_mode",
            "sync_memory_to_qt"
        ];
        for (var i = 0; i < required.length; i++) {
            var k = translationConfigKey(required[i]);
            if (!cfg[k]) throw new Error("Missing config key: " + k);
        }
        if (cfg[translationConfigKey("main_thinking_level")].mode !== "select") {
            throw new Error("1.3b mode must be select");
        }
        return "OK:" + Object.keys(cfg).length;
        """,
    )
    res2 = engine.eval_script(cfg_bundle, "qjs_test_config.js")
    assert res2.startswith("OK:"), f"Config test failed: {res2}"
    print(f"[PASS] QuickJS Test 2: config.js executed with real core.js ({res2.split(':')[1]} config fields).")

    # Test 3: Execute translate.js end-to-end on gemini-4-hydrogen (verify LOW clamp, prose_examples, hard_pronoun_lock)
    tr_bundle = build_vbook_harness(
        engine.core_js,
        src_map,
        """
        load('translate.js');
        __MOCK_CONFIG__[translationConfigKey("api_key_lines")] = "AIzaSyTestKey0001\\nAIzaSyTestKey0002";
        __MOCK_CONFIG__[translationConfigKey("enable_deepseek")] = "true";
        __MOCK_CONFIG__[translationConfigKey("deepseek_api_key_lines")] = "sk-test-deepseek-0001";
        __MOCK_CONFIG__[translationConfigKey("deepseek_rescue_fallback")] = "true";
        __MOCK_CONFIG__[translationConfigKey("deepseek_context_engine")] = "false";
        __MOCK_CONFIG__[translationConfigKey("qt_polish_mode")] = "false";
        __MOCK_CONFIG__[translationConfigKey("free_tier_eco_mode")] = "true";
        __MOCK_CONFIG__[translationConfigKey("main_thinking_level")] = "balanced";
        __MOCK_HTTP_HANDLER__ = function(url, opts) {
            var body = JSON.parse(opts.body || "{}");
            var tc = body.generationConfig && body.generationConfig.thinkingConfig;
            if (!tc || tc.thinkingLevel !== "LOW") {
                throw new Error("Expected gemini-4-hydrogen thinkingLevel=LOW, got " + JSON.stringify(tc));
            }
            var sysText = body.systemInstruction && body.systemInstruction.parts && body.systemInstruction.parts[0].text || "";
            if (sysText.indexOf("<prose_examples>") < 0) throw new Error("Missing <prose_examples>");
            if (sysText.lastIndexOf("<hard_pronoun_lock>") < sysText.indexOf("<prose_examples>")) {
                throw new Error("<hard_pronoun_lock> must be after <prose_examples>");
            }
            return {
                ok: true,
                status: 200,
                text: JSON.stringify({
                    candidates: [{
                        finishReason: "STOP",
                        content: { parts: [{ text: "Đây là bản dịch thử nghiệm chương truyện trên QuickJS thật." }] }
                    }]
                })
            };
        };
        var raw = execute("这是一个用于测试的中文小说章节内容。", "zh", "vi", "chapterContent", "gemini-4-hydrogen", "natural");
        var parsed = JSON.parse(raw);
        if (parsed.code !== 0) throw new Error("translate.js failed: " + raw);
        if (String(parsed.data).indexOf("QuickJS") < 0) throw new Error("Unexpected output: " + parsed.data);
        return "OK";
        """,
    )
    res3 = engine.eval_script(tr_bundle, "qjs_test_translate.js")
    assert res3 == "OK", f"Translate test failed: {res3}"
    print("[PASS] QuickJS Test 3: translate.js end-to-end (gemini-4-hydrogen LOW clamp + prose_examples + hard_pronoun_lock).")

    # Test 4: Verify HTTP 504 scope-poisoning -> Script.execute isolated fetch rescue on real QuickJS-ng
    iso_bundle = build_vbook_harness(
        engine.core_js,
        src_map,
        """
        load('translate.js');
        __MOCK_CONFIG__[translationConfigKey("api_key_lines")] = "AIzaSyTestKey0001\\nAIzaSyTestKey0002";
        __MOCK_CONFIG__[translationConfigKey("enable_deepseek")] = "true";
        __MOCK_CONFIG__[translationConfigKey("deepseek_api_key_lines")] = "sk-test-deepseek-0001";
        __MOCK_CONFIG__[translationConfigKey("deepseek_rescue_fallback")] = "true";
        __MOCK_CONFIG__[translationConfigKey("deepseek_context_engine")] = "false";
        __MOCK_CONFIG__[translationConfigKey("qt_polish_mode")] = "false";
        __MOCK_CONFIG__[translationConfigKey("free_tier_eco_mode")] = "true";
        __MOCK_CONFIG__[translationConfigKey("main_thinking_level")] = "balanced";
        var dsCalled = 0;
        __MOCK_HTTP_HANDLER__ = function(url, opts) {
            if (url.indexOf("generativelanguage.googleapis.com") >= 0) {
                return { ok: false, status: 504, text: "" };
            }
            if (url.indexOf("api.gitapihub.com") >= 0) {
                dsCalled++;
                return {
                    ok: true,
                    status: 200,
                    text: JSON.stringify({
                        choices: [{
                            finish_reason: "stop",
                            message: { content: "DeepSeek cứu hộ thành công qua Script.execute trên QuickJS thật." }
                        }]
                    })
                };
            }
            return { ok: false, status: 500, text: "" };
        };
        var raw = execute("这是一段触发超时并由深度求索救援的测试章节。", "zh", "vi", "chapterContent", "gemini-4-hydrogen", "natural");
        var parsed = JSON.parse(raw);
        if (parsed.code !== 0) throw new Error("Rescue failed: " + raw);
        if (!_LLM_HTTP_SCOPE_POISONED) throw new Error("Expected _LLM_HTTP_SCOPE_POISONED=true");
        if (dsCalled < 1) throw new Error("Expected DeepSeek rescue call");
        if (String(parsed.data).indexOf("Script.execute") < 0) throw new Error("Unexpected rescue text: " + parsed.data);
        return "OK";
        """,
    )
    res4 = engine.eval_script(iso_bundle, "qjs_test_isolated_rescue.js")
    assert res4 == "OK", f"Isolated rescue test failed: {res4}"
    print("[PASS] QuickJS Test 4: HTTP 504 CoroutineScope poison -> Script.execute isolated DeepSeek rescue.")

    # Test 5: Execute core action scripts on real QuickJS-ng
    for action_fn in ["status-check.js", "reset-keys.js", "reset-defaults.js", "reset-context.js"]:
        act_bundle = build_vbook_harness(
            engine.core_js,
            src_map,
            f"""
            load('{action_fn}');
            var raw = execute();
            var parsed = JSON.parse(raw);
            if (parsed.code !== 0) throw new Error("{action_fn} failed: " + raw);
            return "OK";
            """,
        )
        res5 = engine.eval_script(act_bundle, f"qjs_test_{action_fn}")
        assert res5 == "OK", f"Action {action_fn} failed: {res5}"
    print("[PASS] QuickJS Test 5: Action scripts (status-check, reset-keys, reset-defaults, reset-context) all OK.")
    return True


def main():
    parser = argparse.ArgumentParser(description="ES5/Rhino static audit + real vBook 1.3.7 QuickJS-ng tests.")
    parser.add_argument("--vbook-home", default=DEFAULT_VBOOK_HOME, help="Path to vBook Desktop installation.")
    parser.add_argument("--require-vbook", action="store_true", help="Fail if vBook Desktop runtime is not available.")
    args = parser.parse_args()

    ok_es5 = run_es5_rhino_audit()
    if not ok_es5:
        sys.exit(1)

    ok_qjs = run_vbook_quickjs_tests(args.vbook_home, require_vbook=args.require_vbook)
    if not ok_qjs:
        sys.exit(1)


if __name__ == "__main__":
    main()
