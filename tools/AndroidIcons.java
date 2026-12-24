import java.awt.*;
import java.awt.image.BufferedImage;
import java.nio.file.*;
import javax.imageio.ImageIO;

// Generate all launcher densities from the Play icon. Never use a second illustration.
class AndroidIcons {
    static BufferedImage scale(BufferedImage src, int side, int inset) {
        var image = new BufferedImage(side, side, inset == 0 ? BufferedImage.TYPE_INT_RGB : BufferedImage.TYPE_INT_ARGB);
        var graphics = image.createGraphics();
        graphics.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BICUBIC);
        graphics.drawImage(src, inset, inset, side - 2 * inset, side - 2 * inset, null);
        graphics.dispose();
        return image;
    }
    public static void main(String[] args) throws Exception {
        Path input = Path.of(args[0]), res = Path.of("native/android/res");
        var icon = ImageIO.read(input.toFile());
        if (icon == null || icon.getWidth()!=512 || icon.getHeight()!=512)
            throw new IllegalArgumentException("Expected a 512px Play icon");
        String[] names = {"mdpi", "hdpi", "xhdpi", "xxhdpi", "xxxhdpi"};
        int[] factors = {2,3,4,6,8};
        for (int i=0; i<names.length; i++) {
            Path folder = Files.createDirectories(res.resolve("mipmap-" + names[i]));
            int factor = factors[i];
            var legacy = scale(icon, 24 * factor, 0);
            for (String file : new String[]{"ic_launcher.png", "ic_launcher_round.png"})
                ImageIO.write(legacy, "png", folder.resolve(file).toFile());
            // 70dp centered inside Android's 108dp adaptive canvas.
            var foreground = scale(icon, 54 * factor, (19 * factor + 1) / 2);
            ImageIO.write(foreground, "png", folder.resolve("ic_launcher_foreground.png").toFile());
        }
    }
}
