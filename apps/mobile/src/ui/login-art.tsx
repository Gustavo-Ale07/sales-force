import { Image, StyleSheet, Text, View } from "react-native";
import { colors } from "../theme";
import FOOTER_ART from "../../assets/login/login-footer-art.png";
import { Icon } from "./icons";

/**
 * Login decoration (raster footer art, an illustration, not an icon) and field icons (Lucide). The footer art is the exact SVG of the web login panel (assets/login/login-footer-art.svg, rendered
 * to PNG 1x/2x/3x), shown with the core Image. Tagline and red dash stay as text/view.
 */

export type FieldIconName = "user" | "lock" | "eye" | "eyeOff";

export function FieldIcon({ name, color, size = 22 }: { name: FieldIconName; color: string; size?: number }) {
  return <Icon name={name} color={color} size={size} />;
}

export function LoginArt({ showArt }: { showArt: boolean }) {
  return (
    <View style={styles.footer} pointerEvents="none">
      {showArt && (
        <Image
          testID="login-art"
          source={FOOTER_ART}
          style={styles.art}
          resizeMode="contain"
          accessibilityElementsHidden
          importantForAccessibility="no"
        />
      )}
      <Text style={styles.tagline}>{"ARTIGOS PARA FESTAS\n& CONFEITARIA"}</Text>
      <View style={styles.dash} />
    </View>
  );
}

const styles = StyleSheet.create({
  footer: { alignItems: "center", justifyContent: "flex-end", flexGrow: 1, paddingTop: 8 },
  art: { width: "100%", aspectRatio: 518 / 261, maxHeight: 161 },
  tagline: { fontSize: 12, fontWeight: "500", color: "#2d3860", letterSpacing: 4, lineHeight: 18, textAlign: "center", marginTop: 8 },
  dash: { width: 44, height: 3, backgroundColor: colors.red, marginTop: 10, marginBottom: 12 },
});
