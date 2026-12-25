package com.brdgpay.bridrail;

import java.lang.reflect.ParameterizedType;
import java.lang.reflect.RecordComponent;
import java.lang.reflect.Type;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/** JSON for the records of {@link Model}, so that the client brings no library into your application. */
final class Json {
    /** Nothing the gateway sends comes near this. Deeper input would only be there to exhaust the stack. */
    private static final int MAX_DEPTH = 64;

    private final String text;
    private int at;

    private Json(String text) {
        this.text = text;
    }

    static final class InvalidException extends Exception {
        private static final long serialVersionUID = 1L;

        InvalidException(String message) {
            super(message);
        }
    }

    // ── Writing ────────────────────────────────────────────────────────────────────────────────────

    /** The fields of a record that are set. */
    static Map<String, Object> fields(Object record) {
        Map<String, Object> fields = new LinkedHashMap<>();
        for (RecordComponent component : record.getClass().getRecordComponents()) {
            try {
                Object value = component.getAccessor().invoke(record);
                if (value != null) fields.put(component.getName(), value);
            } catch (ReflectiveOperationException error) {
                throw new IllegalStateException(error);
            }
        }
        return fields;
    }

    static String write(Object value) {
        StringBuilder out = new StringBuilder();
        write(value, out);
        return out.toString();
    }

    private static void write(Object value, StringBuilder out) {
        if (value == null || value instanceof Number || value instanceof Boolean) out.append(value);
        else if (value instanceof Enum<?> constant) quote(constant.name().toLowerCase(Locale.ROOT), out);
        else if (value instanceof Record) write(fields(value), out);
        else if (value instanceof Map<?, ?> map) {
            String separator = "{";
            for (Map.Entry<?, ?> entry : map.entrySet()) {
                quote(entry.getKey().toString(), out.append(separator));
                write(entry.getValue(), out.append(':'));
                separator = ",";
            }
            out.append(map.isEmpty() ? "{}" : "}");
        } else if (value instanceof Iterable<?> list) {
            out.append('[');
            boolean first = true;
            for (Object item : list) {
                if (!first) out.append(',');
                write(item, out);
                first = false;
            }
            out.append(']');
        } else quote(value.toString(), out);
    }

    private static void quote(String value, StringBuilder out) {
        out.append('"');
        for (int i = 0; i < value.length(); i++) {
            char c = value.charAt(i);
            if (c == '"' || c == '\\') out.append('\\').append(c);
            else if (c < 0x20) out.append(String.format("\\u%04x", (int) c));
            else out.append(c);
        }
        out.append('"');
    }

    // ── Reading ────────────────────────────────────────────────────────────────────────────────────

    static <T> T read(String text, Class<T> type) throws InvalidException {
        return type.cast(convert(parse(text), type));
    }

    /** Maps, lists, String, Long, Double, Boolean and null. */
    static Object parse(String text) throws InvalidException {
        Json json = new Json(text);
        Object value = json.value(0);
        json.space();
        if (json.at < text.length()) throw json.invalid();
        return value;
    }

    static Map<String, Object> names(Map<?, ?> map) {
        Map<String, Object> named = new LinkedHashMap<>();
        map.forEach((name, value) -> named.put(String.valueOf(name), value));
        return named;
    }

    private static Object convert(Object value, Type type) throws InvalidException {
        if (value == null || type == Object.class) return value;
        if (type instanceof ParameterizedType generic) {
            Type inner = generic.getActualTypeArguments()[generic.getActualTypeArguments().length - 1];
            if (generic.getRawType() == List.class && value instanceof List<?> list) {
                List<Object> items = new ArrayList<>();
                for (Object item : list) items.add(convert(item, inner));
                return items;
            }
            if (value instanceof Map<?, ?> map) return names(map);
        } else if (type instanceof Class<?> wanted) {
            if (wanted.isInstance(value)) return value;
            if (wanted == Double.class && value instanceof Long whole) return whole.doubleValue();
            if (wanted.isEnum() && value instanceof String text) return constant(wanted, text);
            if (wanted.isRecord() && value instanceof Map<?, ?> map) return record(wanted, map);
        }
        throw new InvalidException("Unexpected " + value.getClass().getSimpleName() + " for " + type.getTypeName());
    }

    /** A value from a later version of the gateway is UNKNOWN where there is one, and null elsewhere. */
    private static Object constant(Class<?> type, String text) {
        Object unknown = null;
        for (Object candidate : type.getEnumConstants()) {
            String name = ((Enum<?>) candidate).name();
            if (name.equals(text.toUpperCase(Locale.ROOT))) return candidate;
            if (name.equals("UNKNOWN")) unknown = candidate;
        }
        return unknown;
    }

    private static Object record(Class<?> type, Map<?, ?> map) throws InvalidException {
        RecordComponent[] components = type.getRecordComponents();
        Object[] values = new Object[components.length];
        Class<?>[] types = new Class<?>[components.length];
        for (int i = 0; i < components.length; i++) {
            types[i] = components[i].getType();
            values[i] = convert(map.get(components[i].getName()), components[i].getGenericType());
        }
        try {
            return type.getDeclaredConstructor(types).newInstance(values);
        } catch (ReflectiveOperationException error) {
            throw new IllegalStateException(error);
        }
    }

    private Object value(int depth) throws InvalidException {
        if (depth > MAX_DEPTH) throw invalid();
        space();
        if (at >= text.length()) throw invalid();
        char c = text.charAt(at);
        if (c == '"') return string();
        if (c == '{') {
            Map<String, Object> map = new LinkedHashMap<>();
            at++;
            if (next('}')) return map;
            do {
                space();
                String name = string();
                expect(':');
                map.put(name, value(depth + 1));
            } while (next(','));
            expect('}');
            return map;
        }
        if (c == '[') {
            List<Object> list = new ArrayList<>();
            at++;
            if (next(']')) return list;
            do list.add(value(depth + 1)); while (next(','));
            expect(']');
            return list;
        }
        for (Object[] word : new Object[][] {{"true", true}, {"false", false}, {"null", null}}) {
            if (text.startsWith((String) word[0], at)) {
                at += ((String) word[0]).length();
                return word[1];
            }
        }
        int start = at;
        while (at < text.length() && "+-.eE0123456789".indexOf(text.charAt(at)) >= 0) at++;
        String number = text.substring(start, at);
        if (!number.matches("-?(0|[1-9]\\d*)(\\.\\d+)?([eE][+-]?\\d{1,3})?")) throw invalid();
        try {
            // A Long or an error: an amount is never rounded.
            if (number.matches("-?\\d+")) return Long.valueOf(number);
            return new BigDecimal(number).doubleValue();
        } catch (NumberFormatException error) {
            throw invalid();
        }
    }

    private String string() throws InvalidException {
        if (at >= text.length() || text.charAt(at++) != '"') throw invalid();
        StringBuilder out = new StringBuilder();
        while (at < text.length()) {
            char c = text.charAt(at++);
            if (c == '"') return out.toString();
            if (c < 0x20) throw invalid();
            if (c != '\\') {
                out.append(c);
                continue;
            }
            if (at >= text.length()) throw invalid();
            char escaped = text.charAt(at++);
            if (escaped == 'u') {
                if (at + 4 > text.length() || !text.substring(at, at + 4).matches("[0-9a-fA-F]{4}")) throw invalid();
                out.append((char) Integer.parseInt(text.substring(at, at + 4), 16));
                at += 4;
                continue;
            }
            int which = "\"\\/bfnrt".indexOf(escaped);
            if (which < 0) throw invalid();
            out.append("\"\\/\b\f\n\r\t".charAt(which));
        }
        throw invalid();
    }

    private void space() {
        while (at < text.length() && " \t\r\n".indexOf(text.charAt(at)) >= 0) at++;
    }

    private boolean next(char c) {
        space();
        if (at >= text.length() || text.charAt(at) != c) return false;
        at++;
        return true;
    }

    private void expect(char c) throws InvalidException {
        if (!next(c)) throw invalid();
    }

    private InvalidException invalid() {
        return new InvalidException("Not valid JSON at character " + at);
    }
}
