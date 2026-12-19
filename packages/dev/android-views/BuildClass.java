
import java.io.*; import java.util.*; import java.util.zip.*;
import net.bytebuddy.jar.asm.*; import net.bytebuddy.jar.asm.commons.*;
/** layoutlib carries android.os.Build as android.os._Original_Build: puts it back under its own name. */
public class BuildClass {
  public static void main(String[] a) throws Exception {
    String from = "android/os/_Original_Build", to = "android/os/Build";
    Remapper names = new Remapper() { @Override public String map(String n) { return n.equals(from) || n.startsWith(from + "$") ? to + n.substring(from.length()) : n; } };
    try (ZipFile in = new ZipFile(a[0]); ZipOutputStream out = new ZipOutputStream(new FileOutputStream(a[1]))) {
      for (Enumeration<? extends ZipEntry> e = in.entries(); e.hasMoreElements();) {
        ZipEntry z = e.nextElement();
        if (!z.getName().startsWith(from) || !z.getName().endsWith(".class")) continue;
        ClassWriter w = new ClassWriter(0);
        new ClassReader(in.getInputStream(z).readAllBytes()).accept(new ClassRemapper(w, names), 0);
        out.putNextEntry(new ZipEntry(to + z.getName().substring(from.length()))); out.write(w.toByteArray()); out.closeEntry();
      }
    }
  }
}