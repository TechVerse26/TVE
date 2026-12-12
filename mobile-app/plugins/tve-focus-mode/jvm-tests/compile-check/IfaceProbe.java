import java.nio.file.*;
import java.util.*;

/** Reads fully-qualified JDK type names (nested ones with dots) and prints "I name" for interfaces, "C name" for classes/enums, "? name" if unknown. */
public class IfaceProbe {
    public static void main(String[] args) throws Exception {
        for (String name : Files.readAllLines(Paths.get(args[0]))) {
            if (name.isBlank()) continue;
            Class<?> c = null;
            String n = name;
            while (c == null) {
                try {
                    c = Class.forName(n, false, IfaceProbe.class.getClassLoader());
                } catch (Throwable t) {
                    int i = n.lastIndexOf('.');
                    if (i < 0) break;
                    n = n.substring(0, i) + "$" + n.substring(i + 1);
                }
            }
            System.out.println((c == null ? "?" : c.isInterface() ? "I" : "C") + " " + name);
        }
    }
}
