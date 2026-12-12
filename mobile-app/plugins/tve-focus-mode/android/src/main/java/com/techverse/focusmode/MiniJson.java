package com.techverse.focusmode;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * A small strict JSON reader for the plan the app hands over. It exists so the rules above can be tested on a plain JVM with no Android
 * (org.json is part of Android, not of Java) and so the blocker's reading of a damaged file never depends on a library's leniency.
 *
 * Result types: Map&lt;String,Object&gt;, List&lt;Object&gt;, String, Long (whole numbers), Double, Boolean, or null for JSON null.
 * Anything that is not valid JSON throws IllegalArgumentException.
 */
final class MiniJson {
    private static final int MAX_DEPTH = 24;

    private final String s;
    private int i;

    private MiniJson(String s) {
        this.s = s;
    }

    static Object parse(String text) {
        if (text == null) throw new IllegalArgumentException("no text");
        MiniJson p = new MiniJson(text);
        p.skipSpace();
        Object v = p.value(0);
        p.skipSpace();
        if (p.i != p.s.length()) throw p.fail("unexpected text after the value");
        return v;
    }

    private IllegalArgumentException fail(String why) {
        return new IllegalArgumentException(why + " at " + i);
    }

    private void skipSpace() {
        while (i < s.length()) {
            char c = s.charAt(i);
            if (c == ' ' || c == '\t' || c == '\n' || c == '\r') i++;
            else break;
        }
    }

    private Object value(int depth) {
        if (depth > MAX_DEPTH) throw fail("nested too deeply");
        if (i >= s.length()) throw fail("unexpected end");
        char c = s.charAt(i);
        switch (c) {
            case '{': return object(depth);
            case '[': return array(depth);
            case '"': return string();
            case 't': literal("true"); return Boolean.TRUE;
            case 'f': literal("false"); return Boolean.FALSE;
            case 'n': literal("null"); return null;
            default:
                if (c == '-' || (c >= '0' && c <= '9')) return number();
                throw fail("unexpected character");
        }
    }

    private void literal(String word) {
        if (!s.startsWith(word, i)) throw fail("bad literal");
        i += word.length();
    }

    private Map<String, Object> object(int depth) {
        Map<String, Object> out = new LinkedHashMap<String, Object>();
        i++;                                   // {
        skipSpace();
        if (peek() == '}') { i++; return out; }
        while (true) {
            skipSpace();
            if (peek() != '"') throw fail("expected a key");
            String key = string();
            skipSpace();
            if (peek() != ':') throw fail("expected ':'");
            i++;
            skipSpace();
            out.put(key, value(depth + 1));
            skipSpace();
            char c = peek();
            i++;
            if (c == '}') return out;
            if (c != ',') throw fail("expected ',' or '}'");
        }
    }

    private List<Object> array(int depth) {
        List<Object> out = new ArrayList<Object>();
        i++;                                   // [
        skipSpace();
        if (peek() == ']') { i++; return out; }
        while (true) {
            skipSpace();
            out.add(value(depth + 1));
            skipSpace();
            char c = peek();
            i++;
            if (c == ']') return out;
            if (c != ',') throw fail("expected ',' or ']'");
        }
    }

    private char peek() {
        if (i >= s.length()) throw fail("unexpected end");
        return s.charAt(i);
    }

    private String string() {
        StringBuilder b = new StringBuilder();
        i++;                                   // opening quote
        while (true) {
            if (i >= s.length()) throw fail("unterminated string");
            char c = s.charAt(i++);
            if (c == '"') return b.toString();
            if (c < 0x20) throw fail("control character in string");
            if (c != '\\') { b.append(c); continue; }
            if (i >= s.length()) throw fail("unterminated escape");
            char e = s.charAt(i++);
            switch (e) {
                case '"': b.append('"'); break;
                case '\\': b.append('\\'); break;
                case '/': b.append('/'); break;
                case 'b': b.append('\b'); break;
                case 'f': b.append('\f'); break;
                case 'n': b.append('\n'); break;
                case 'r': b.append('\r'); break;
                case 't': b.append('\t'); break;
                case 'u':
                    if (i + 4 > s.length()) throw fail("short \\u escape");
                    int code = 0;
                    for (int k = 0; k < 4; k++) {
                        int d = Character.digit(s.charAt(i + k), 16);
                        if (d < 0) throw fail("bad \\u escape");
                        code = code * 16 + d;
                    }
                    i += 4;
                    b.append((char) code);
                    break;
                default: throw fail("bad escape");
            }
        }
    }

    private Object number() {
        int start = i;
        if (s.charAt(i) == '-') i++;
        if (i >= s.length()) throw fail("bad number");
        if (s.charAt(i) == '0') i++;
        else if (s.charAt(i) >= '1' && s.charAt(i) <= '9') while (i < s.length() && Character.isDigit(s.charAt(i))) i++;
        else throw fail("bad number");
        boolean whole = true;
        if (i < s.length() && s.charAt(i) == '.') {
            whole = false;
            i++;
            int from = i;
            while (i < s.length() && s.charAt(i) >= '0' && s.charAt(i) <= '9') i++;
            if (i == from) throw fail("bad fraction");
        }
        if (i < s.length() && (s.charAt(i) == 'e' || s.charAt(i) == 'E')) {
            whole = false;
            i++;
            if (i < s.length() && (s.charAt(i) == '+' || s.charAt(i) == '-')) i++;
            int from = i;
            while (i < s.length() && s.charAt(i) >= '0' && s.charAt(i) <= '9') i++;
            if (i == from) throw fail("bad exponent");
        }
        String text = s.substring(start, i);
        try {
            if (whole) return Long.valueOf(Long.parseLong(text));
            return Double.valueOf(Double.parseDouble(text));
        } catch (NumberFormatException e) {
            throw fail("bad number");
        }
    }
}
