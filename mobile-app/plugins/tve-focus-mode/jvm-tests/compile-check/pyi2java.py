#!/usr/bin/env python3
"""
Projects the Chaquopy Android type stubs (.pyi, generated from the real android.jar) into Java source stubs,
so that javac can compile-check code that uses the Android API when no Android SDK can be downloaded.

  python3 pyi2java.py <stubs root containing android-stubs/ org-stubs/ java-stubs/> <output dir>

What survives the projection (and what does not):
  + every class / interface / enum / nested type, all constructors, methods, static methods, constants, public fields
  + parameter types, exactly (the stubs spell them as unions like `int | java.jint | java.lang.Integer`)
  - return types of primitives are "lossy" in the stubs (int/long/short/byte are all `int`; float/double are `float`) -> int / float
  - `throws` clauses are not in the stubs -> added from a short table (THROWS) for the checked exceptions the plugin code handles
  - abstract / final modifiers are not in the stubs -> everything is concrete, interface methods are `default`
Bodies are `throw new RuntimeException("stub")`: the output is for compiling against, never for running.
"""
import ast
import keyword
import os
import re
import sys

ROOT, OUT = sys.argv[1], sys.argv[2]

# checked exceptions that the real API declares but the stubs do not show: (class, method) -> exceptions
THROWS = {
    ("android.content.pm.PackageManager", "getApplicationInfo"): "android.content.pm.PackageManager.NameNotFoundException",
    ("android.content.pm.PackageManager", "getApplicationIcon"): "android.content.pm.PackageManager.NameNotFoundException",
    ("android.content.pm.PackageManager", "getApplicationLogo"): "android.content.pm.PackageManager.NameNotFoundException",
    ("android.content.pm.PackageManager", "getPackageInfo"): "android.content.pm.PackageManager.NameNotFoundException",
    ("android.content.pm.PackageManager", "getActivityInfo"): "android.content.pm.PackageManager.NameNotFoundException",
    ("android.content.pm.PackageManager", "getServiceInfo"): "android.content.pm.PackageManager.NameNotFoundException",
    ("android.content.pm.PackageManager", "getResourcesForApplication"): "android.content.pm.PackageManager.NameNotFoundException",
    ("android.content.pm.PackageManager", "getApplicationEnabledSetting"): None,
    ("org.json.JSONObject", "put"): "org.json.JSONException",
    ("org.json.JSONObject", "getString"): "org.json.JSONException",
    ("org.json.JSONObject", "getInt"): "org.json.JSONException",
    ("org.json.JSONObject", "getBoolean"): "org.json.JSONException",
    ("org.json.JSONObject", "getJSONArray"): "org.json.JSONException",
    ("org.json.JSONObject", "getJSONObject"): "org.json.JSONException",
    ("org.json.JSONArray", "getString"): "org.json.JSONException",
    ("org.json.JSONArray", "getJSONObject"): "org.json.JSONException",
    ("org.json.JSONArray", "getInt"): "org.json.JSONException",
}
THROWS = {k: v for k, v in THROWS.items() if v}
THROWS_CTOR = {
    ("org.json.JSONObject", "java.lang.String"): "org.json.JSONException",
    ("org.json.JSONObject", "org.json.JSONTokener"): "org.json.JSONException",
    ("org.json.JSONObject", "org.json.JSONObject,java.lang.String[]"): "org.json.JSONException",
    ("org.json.JSONArray", "java.lang.String"): "org.json.JSONException",
    ("org.json.JSONArray", "org.json.JSONTokener"): "org.json.JSONException",
    ("org.json.JSONArray", "java.lang.Object"): "org.json.JSONException",
}

# the stubs do not show visibility: these framework hooks are `protected` in the real API (needed so the plugin's overrides are checked right)
PROTECTED = {
    "android.app.Activity": {"onCreate", "onStart", "onRestart", "onResume", "onPause", "onStop", "onDestroy", "onPostCreate", "onPostResume", "onNewIntent",
                             "onSaveInstanceState", "onRestoreInstanceState", "onActivityResult", "onUserLeaveHint",
                             "onTitleChanged", "onChildTitleChanged", "onCreateDialog", "onPrepareDialog"},
    "android.view.ContextThemeWrapper": {"onApplyThemeResource"},
    "android.widget.LinearLayout": {"onMeasure"},
    "android.view.View": {"onDraw", "onMeasure", "onLayout", "onSizeChanged", "onAttachedToWindow", "onDetachedFromWindow", "onVisibilityChanged",
                          "onFinishInflate", "onFocusChanged", "onScrollChanged", "onConfigurationChanged", "onCreateDrawableState",
                          "onSaveInstanceState", "onRestoreInstanceState", "onWindowVisibilityChanged", "onAnimationStart", "onAnimationEnd"},
}
NUMERIC_VALUE = {"byteValue": "byte", "shortValue": "short", "intValue": "int", "longValue": "long", "floatValue": "float", "doubleValue": "double"}   # lossy in the stubs; Number declares them exactly
# JDK I/O classes that framework classes extend (ParcelFileDescriptor.AutoCloseInputStream ...): their lossy overrides / missing no-arg
# constructors cannot be projected faithfully, and nothing in the plugin touches them -> the stub simply does not extend them
DROP_SUPER = {"java.io.InputStream", "java.io.OutputStream", "java.io.FileInputStream", "java.io.FileOutputStream",
              "java.io.FilterInputStream", "java.io.FilterOutputStream"}
# interfaces whose two parents declare the same method (abstract in reality; `default` in the stubs would be ambiguous)
EMPTY_BODY = {"android.content.res.XmlResourceParser"}
# generic collections whose wildcard-typed overrides (`? extends K`) the stubs cannot express: they just do not implement java.util.Map
NO_BASES = {"android.util.ArrayMap"}
# java.lang.Object's own methods, by name and number of parameters: a framework class that merely reuses the name with other parameters
# (NotificationManager.notify(int, Notification), for one) is a different method and must be kept
OBJECT_ARITY = {"getClass": (0,), "notify": (0,), "notifyAll": (0,), "wait": (0, 1, 2), "clone": (0,), "finalize": (0,)}
IFACE_SKIP = {"toString", "equals", "hashCode"}

PRIM = {"java.jint": "int", "java.jlong": "long", "java.jshort": "short", "java.jbyte": "byte", "java.jchar": "char",
        "java.jfloat": "float", "java.jdouble": "double", "java.jboolean": "boolean"}
PRIM_ORDER = ["java.jint", "java.jlong", "java.jshort", "java.jbyte", "java.jchar", "java.jfloat", "java.jdouble", "java.jboolean"]
BOX = {"int": "java.lang.Integer", "long": "java.lang.Long", "short": "java.lang.Short", "byte": "java.lang.Byte", "char": "java.lang.Character",
       "float": "java.lang.Float", "double": "java.lang.Double", "boolean": "java.lang.Boolean"}
BUILTIN = {"int": "int", "float": "float", "bool": "boolean", "str": "java.lang.String", "bytes": "byte[]", "object": "java.lang.Object"}

# ------------------------------------------------------------------------------------------------ discovering modules


def modules():
    """(package, path, generate?) for every stub module."""
    for top, pkg_root, generate_all in (("android-stubs", "android", True), ("org-stubs", "org", True), ("java-stubs", "java", False)):
        base = os.path.join(ROOT, top)
        for dirpath, _dirs, files in os.walk(base):
            if "__init__.pyi" not in files:
                continue
            rel = os.path.relpath(dirpath, base)
            pkg = pkg_root if rel == "." else pkg_root + "." + rel.replace(os.sep, ".")
            yield pkg, os.path.join(dirpath, "__init__.pyi"), top != "java-stubs"
    # java-stubs has some single-file modules (java/chaquopy.pyi, java/primitive.pyi): not needed


def dotted(node):
    if isinstance(node, ast.Name):
        return node.id
    if isinstance(node, ast.Attribute):
        b = dotted(node.value)
        return None if b is None else b + "." + node.attr
    return None


# ------------------------------------------------------------------------------------------------ symbol table
SYMBOLS = {}   # fully qualified class name -> {"iface": bool, "enum": bool}
PARSED = []    # (pkg, tree, generate)


def is_enum(cls):
    for b in cls.bases:
        n = dotted(b.value) if isinstance(b, ast.Subscript) else dotted(b)
        if n == "java.lang.Enum":
            return True
    return False


def is_annotation(cls):
    return any(dotted(b) == "java.lang.annotation.Annotation" for b in cls.bases)


CLASSDEFS = {}


def register(cls, prefix, pkg, chain):
    fq = prefix + cls.name
    has_init = any(isinstance(n, ast.FunctionDef) and n.name == "__init__" for n in cls.body)
    has_static = any(isinstance(n, ast.FunctionDef) and "staticmethod" in {dotted(d) for d in n.decorator_list} for n in cls.body)
    has_inst_field = any(isinstance(n, ast.AnnAssign) and not (isinstance(n.annotation, ast.Subscript) and dotted(n.annotation.value) == "typing.ClassVar") for n in cls.body)
    # no visible constructor usually means "interface" -- but classes with a hidden constructor (Bitmap, Insets, Parcel ...) look the same,
    # so static methods or instance fields mean "class" (interfaces have neither in the Android API)
    SYMBOLS[fq] = {"iface": not has_init and not has_static and not has_inst_field and not is_enum(cls), "enum": is_enum(cls)}
    CLASSDEFS[fq] = (cls, pkg, chain)
    for n in cls.body:
        if isinstance(n, ast.ClassDef):
            register(n, fq + ".", pkg, chain + [fq])


for pkg, path, gen in modules():
    tree = ast.parse(open(path, encoding="utf-8").read())
    PARSED.append((pkg, tree, gen))
    for n in tree.body:
        if isinstance(n, ast.ClassDef):
            register(n, pkg + ".", pkg, [])


def jdk_interfaces():
    """java.* types are real JDK types here: ask the JDK itself whether each one is an interface."""
    import subprocess, tempfile
    names = sorted(fq for fq in SYMBOLS if fq.startswith("java."))
    with tempfile.NamedTemporaryFile("w", suffix=".txt", delete=False) as f:
        f.write("\n".join(names))
        path = f.name
    probe = os.path.join(os.path.dirname(os.path.abspath(__file__)), "IfaceProbe.java")
    out = subprocess.run(["java", probe, path], capture_output=True, text=True, check=True).stdout
    os.unlink(path)
    for line in out.splitlines():
        kind, name = line.split(" ", 1)
        if kind in ("I", "C"):
            SYMBOLS[name]["iface"] = kind == "I"
            SYMBOLS[name]["enum"] = False
    return None


def settle_interfaces():
    """a type that extends a class is a class (it cannot be an interface)."""
    changed = True
    while changed:
        changed = False
        for fq, (cls, pkg, chain) in CLASSDEFS.items():
            if fq.startswith("java.") or not SYMBOLS[fq]["iface"]:
                continue
            for b in cls.bases:
                node = b.value if isinstance(b, ast.Subscript) else b
                n = dotted(node)
                if n in (None, "typing.Generic", "java.lang.Object"):
                    continue
                res = resolve_symbol(n, pkg, chain + [fq])
                if res == "java.lang.Object":
                    continue
                if res and not SYMBOLS[res]["iface"]:
                    SYMBOLS[fq]["iface"] = False
                    changed = True
                    break


# ------------------------------------------------------------------------------------------------ types


class Ctx:
    def __init__(self, pkg, class_generics, method_generics):
        self.pkg = pkg
        self.class_generics = class_generics
        self.method_generics = method_generics


def typevar_name(name):
    return name.split("__")[-1]


def is_typevar(name):
    return name is not None and name.startswith("_") and "__" in name


def qualify_simple(name, ctx):
    """a name written without package: same-module class (possibly nested: Outer.Inner)."""
    return name


def flatten_union(node):
    if isinstance(node, ast.BinOp) and isinstance(node.op, ast.BitOr):
        return flatten_union(node.left) + flatten_union(node.right)
    return [node]


def is_none(node):
    return isinstance(node, ast.Constant) and node.value is None


def jtype(node, ctx, ret=False, targ=False):
    """Java type for an annotation node. targ=True: it is a generic type argument (primitives are boxed, Any is ?)."""
    if node is None:
        return "java.lang.Object"
    if isinstance(node, ast.Constant):
        if node.value is None:
            return "void" if ret else "java.lang.Object"
        if isinstance(node.value, str):
            return jtype(ast.parse(node.value, mode="eval").body, ctx, ret, targ)
        if node.value is Ellipsis:
            return "java.lang.Object"
    if isinstance(node, ast.BinOp) and isinstance(node.op, ast.BitOr):
        t = pick_union(flatten_union(node), ctx, ret)
        return BOX.get(t, t) if targ else t
    if isinstance(node, ast.Subscript):
        base = dotted(node.value)
        args = node.slice.elts if isinstance(node.slice, ast.Tuple) else [node.slice]
        if base in ("typing.Optional",):
            return jtype(args[0], ctx, ret, targ)
        if base in ("typing.ClassVar", "typing.Final"):
            return jtype(args[0], ctx, ret, targ)
        if base == "java.chaquopy.JavaArray":
            return jtype(args[0], ctx, False, False) + "[]"
        if base in ("typing.Type",):
            return "java.lang.Class<?>"
        jt = base_name(base, ctx)
        targs = ",".join(jtype(a, ctx, False, True) if not (dotted(a) == "typing.Any") else "?" for a in args)
        return f"{jt}<{targs}>"
    name = dotted(node)
    if name is None:
        return "java.lang.Object"
    return base_name(name, ctx, ret=ret, targ=targ)


PRIM_ARRAYS = {"java.chaquopy.JavaArrayJBoolean": "boolean[]", "java.chaquopy.JavaArrayJByte": "byte[]", "java.chaquopy.JavaArrayJChar": "char[]",
               "java.chaquopy.JavaArrayJDouble": "double[]", "java.chaquopy.JavaArrayJFloat": "float[]", "java.chaquopy.JavaArrayJInt": "int[]",
               "java.chaquopy.JavaArrayJLong": "long[]", "java.chaquopy.JavaArrayJShort": "short[]"}


def base_name(name, ctx, ret=False, targ=False):
    if name in PRIM_ARRAYS:
        return PRIM_ARRAYS[name]
    if name in PRIM:
        t = PRIM[name]
        return BOX[t] if targ else t
    if name in BUILTIN:
        t = BUILTIN[name]
        if t == "float" and not ret:
            t = "float"
        return BOX.get(t, t) if targ else t
    if name == "typing.Type":
        return "java.lang.Class<?>"
    if name == "typing.Any":
        return "java.lang.Object"
    if name == "java.lang.Object":
        return "java.lang.Object"
    last = name.split(".")[-1]
    if is_typevar(last):
        return typevar_name(last)
    return name


def pick_union(alts, ctx, ret):
    alts = [a for a in alts if not is_none(a)]
    names = [dotted(a) if not isinstance(a, ast.Subscript) else dotted(a.value) for a in alts]
    for p in PRIM_ORDER:
        if p in names:
            return PRIM[p]
    # prefer a real Java class alternative over the builtins that Chaquopy also accepts
    for a, n in zip(alts, names):
        if n not in BUILTIN and n != "typing.Any":
            return jtype(a, ctx, ret)
    if "str" in names:
        return "java.lang.String"
    if "float" in names:
        return "float"
    if "int" in names:
        return "int"
    if "bool" in names:
        return "boolean"
    return jtype(alts[0], ctx, ret) if alts else "java.lang.Object"


def erase(t):
    return re.sub(r"<.*>", "", t)


def used_typevars(node):
    found = []
    for n in ast.walk(node):
        nm = dotted(n) if isinstance(n, (ast.Name, ast.Attribute)) else None
        if nm and is_typevar(nm.split(".")[-1]):
            found.append(typevar_name(nm.split(".")[-1]))
    return found


# ------------------------------------------------------------------------------------------------ generating


def default_value(t):
    if t == "boolean":
        return "false"
    if t in ("int", "short", "byte", "char", "long"):
        return "0"
    if t in ("float", "double"):
        return "0"
    if t == "java.lang.String":
        return '""'
    return "null"


def class_generics_of(cls):
    for b in cls.bases:
        if isinstance(b, ast.Subscript) and dotted(b.value) == "typing.Generic":
            elts = b.slice.elts if isinstance(b.slice, ast.Tuple) else [b.slice]
            return [typevar_name(dotted(e).split(".")[-1]) for e in elts]
    return []


def resolve_symbol(name, pkg, outer_chain):
    """find the fully qualified class a base refers to (qualified, same-module simple, or nested of an enclosing class)."""
    if name in SYMBOLS:
        return name
    cand = pkg + "." + name
    if cand in SYMBOLS:
        return cand
    for outer in reversed(outer_chain):
        cand = outer + "." + name
        if cand in SYMBOLS:
            return cand
    return None


def gen_class(cls, pkg, outer_chain, indent, top_level):
    fq = (outer_chain[-1] if outer_chain else pkg) + "." + cls.name
    if is_annotation(cls):
        return ""
    sym = SYMBOLS[fq]
    cg = class_generics_of(cls)
    ctx_generics = cg
    pad = "    " * indent
    out = []

    bases = []
    for b in cls.bases:
        node = b.value if isinstance(b, ast.Subscript) else b
        n = dotted(node)
        if n in (None, "typing.Generic", "java.lang.Object"):
            continue
        if n == "java.lang.Enum":
            continue
        if resolve_symbol(n, pkg, outer_chain + [fq]) == "java.lang.Object":
            continue
        if n in DROP_SUPER or fq in EMPTY_BODY or fq in NO_BASES:
            continue
        bases.append(b)

    base_types = []
    for b in bases:
        node = b.value if isinstance(b, ast.Subscript) else b
        n = dotted(node)
        res = resolve_symbol(n, pkg, outer_chain + [fq])
        iface = SYMBOLS[res]["iface"] if res else (n.split(".")[-1] in ("Runnable", "Comparable"))
        ctx = Ctx(pkg, cg, [])
        base_types.append((jtype(b, ctx), iface))

    mods = "public " + ("" if top_level else "static ")
    gens = f"<{','.join(cg)}>" if cg else ""
    if sym["iface"]:
        ext = ", ".join(t for t, _ in base_types)
        head = f"{mods}interface {cls.name}{gens}" + (f" extends {ext}" if ext else "")
    elif sym["enum"]:
        impl = ", ".join(t for t, i in base_types if i)
        head = f"public {'' if top_level else 'static '}enum {cls.name}" + (f" implements {impl}" if impl else "")
    else:
        sup = [t for t, i in base_types if not i]
        impl = [t for t, i in base_types if i]
        head = f"{mods}class {cls.name}{gens}"
        if sup:
            head += f" extends {sup[0]}"
            impl = impl + sup[1:]       # (cannot happen for real classes; keeps the output compilable)
        if impl:
            head += " implements " + ", ".join(impl)
    out.append(f"{pad}{head} {{")

    seen = set()
    enum_consts = []
    body_lines = []
    for n in cls.body:
        if fq in EMPTY_BODY:
            break
        if isinstance(n, ast.ClassDef):
            body_lines.append(gen_class(n, pkg, outer_chain + [fq], indent + 1, False))
        elif isinstance(n, ast.AnnAssign) and isinstance(n.target, ast.Name):
            ann = n.annotation
            is_cv = isinstance(ann, ast.Subscript) and dotted(ann.value) == "typing.ClassVar"
            ctx = Ctx(pkg, ctx_generics, [])
            t = jtype(ann, ctx)
            nm = n.target.id
            if nm in seen:
                continue
            seen.add(nm)
            if sym["enum"] and is_cv and (t == cls.name or t.endswith("." + cls.name) or t.split("<")[0] == cls.name):
                enum_consts.append(nm)
            elif is_cv:
                body_lines.append(f"{pad}    public static final {t} {nm} = {default_value(t)};")
            elif not sym["iface"]:
                body_lines.append(f"{pad}    public {t} {nm};")
        elif isinstance(n, ast.FunctionDef):
            body_lines.append(gen_method(n, cls, fq, pkg, ctx_generics, sym, seen, pad, outer_chain))
    if sym["enum"]:
        out.append(f"{pad}    " + (", ".join(enum_consts) if enum_consts else "") + ";")
    if not sym["iface"] and not sym["enum"] and not any(k[0] == "<init>" and k[1] == () for k in seen if isinstance(k, tuple)):
        # marked "for removal" so that javac warns if the plugin's own code ever relies on a constructor the real API does not have
        body_lines.insert(0, f"{pad}    @Deprecated(forRemoval = true) public {cls.name}() {{ throw new RuntimeException(\"stub\"); }}")
    out.extend(l for l in body_lines if l)
    out.append(f"{pad}}}")
    return "\n".join(out)


def gen_method(fn, cls, fq, pkg, class_generics, sym, seen, pad, outer_chain):
    decos = {dotted(d) for d in fn.decorator_list}
    static = "staticmethod" in decos
    name = fn.name
    if name.endswith("_") and keyword.iskeyword(name[:-1]):
        name = name[:-1]
    is_ctor = name == "__init__"
    if not is_ctor and name.startswith("__"):
        return ""
    if sym["enum"] and (is_ctor or name in ("values", "valueOf")):
        return ""

    ctx0 = Ctx(pkg, class_generics, [])
    args = list(fn.args.posonlyargs) + list(fn.args.args)
    if not static and args:
        args = args[1:]                                   # self
    arity = len(args) + (1 if fn.args.vararg is not None else 0)
    is_object_method = name in OBJECT_ARITY and arity in OBJECT_ARITY[name]
    if not is_ctor and is_object_method:
        return ""
    if sym["iface"] and not static and name in IFACE_SKIP:
        return ""
    params = []
    for i, a in enumerate(args):
        params.append(jtype(a.annotation, ctx0) + f" p{i}")
    if fn.args.vararg is not None:
        vt = jtype(fn.args.vararg.annotation, ctx0)
        params.append(vt + f"... p{len(params)}")

    tv = []
    nodes = [a.annotation for a in args if a.annotation is not None] + ([fn.returns] if fn.returns is not None else [])
    for nd in nodes:
        for t in used_typevars(nd):
            if (static or t not in class_generics) and t not in tv:
                tv.append(t)
    gen_decl = f"<{','.join(tv)}> " if tv else ""

    sig_types = tuple(erase(p.rsplit(" ", 1)[0]) for p in params)
    if is_ctor:
        key = ("<init>", sig_types)
        if key in seen:
            return ""
        seen.add(key)
        thr = THROWS_CTOR.get((fq, ",".join(sig_types)))
        thr_s = f" throws {thr}" if thr else ""
        return f"{pad}    public {cls.name}({', '.join(params)}){thr_s} {{ throw new RuntimeException(\"stub\"); }}"

    ret = jtype(fn.returns, ctx0, ret=True) if fn.returns is not None else "void"
    if name in NUMERIC_VALUE and not params:
        ret = NUMERIC_VALUE[name]
    if name == "charAt" and len(params) == 1:
        ret = "char"                                  # CharSequence.charAt (the stubs spell char as str)
    key = (name, sig_types, static)
    if key in seen:
        return ""
    seen.add(key)
    thr = THROWS.get((fq, name))
    thr_s = f" throws {thr}" if thr else ""
    body = ' { throw new RuntimeException("stub"); }'
    if sym["iface"]:
        mod = "public static " if static else "public default "
    elif name in PROTECTED.get(fq, ()) and not static:
        mod = "protected "
    else:
        mod = "public static " if static else "public "
    return f"{pad}    {mod}{gen_decl}{ret} {name}({', '.join(params)}){thr_s}{body}"


def main():
    jdk_interfaces()
    settle_interfaces()
    count = 0
    for pkg, tree, gen in PARSED:
        if not gen:
            continue
        pdir = os.path.join(OUT, *pkg.split("."))
        os.makedirs(pdir, exist_ok=True)
        for n in tree.body:
            if isinstance(n, ast.ClassDef):
                src = gen_class(n, pkg, [], 0, True)
                if not src:
                    continue
                with open(os.path.join(pdir, n.name + ".java"), "w", encoding="utf-8") as f:
                    f.write(f"package {pkg};\n\n{src}\n")
                count += 1
    print(f"generated {count} top-level types into {OUT}")


main()
