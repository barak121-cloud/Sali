import React from "react";
import { Pressable, StyleSheet, Text, View, type StyleProp, type TextStyle, type ViewStyle } from "react-native";
import { Minus, Plus } from "lucide-react-native";
import { radius, space, type, useColors } from "@/theme";

export function T({
  style,
  variant = "body",
  color,
  children,
  numberOfLines,
  ltr,
}: {
  style?: StyleProp<TextStyle>;
  variant?: keyof typeof type;
  color?: string;
  children: React.ReactNode;
  numberOfLines?: number;
  /** Prices and barcodes stay left-to-right (rule 12). */
  ltr?: boolean;
}) {
  const c = useColors();
  return (
    <Text
      numberOfLines={numberOfLines}
      style={[type[variant], { color: color ?? c.textPrimary, writingDirection: ltr ? "ltr" : "rtl" }, style]}
    >
      {children}
    </Text>
  );
}

export function Card({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  const c = useColors();
  return <View style={[{ backgroundColor: c.bgSurface, borderRadius: radius.card, overflow: "hidden" }, style]}>{children}</View>;
}

export function Separator({ inset = space.l }: { inset?: number }) {
  const c = useColors();
  return <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: c.separator, marginStart: inset }} />;
}

export function PrimaryButton({ title, onPress, disabled }: { title: string; onPress: () => void; disabled?: boolean }) {
  const c = useColors();
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        height: 50,
        borderRadius: 25,
        backgroundColor: c.tint,
        alignItems: "center",
        justifyContent: "center",
        opacity: disabled ? 0.3 : pressed ? 0.85 : 1,
      })}
    >
      <Text style={[type.headline, { color: "#fff" }]}>{title}</Text>
    </Pressable>
  );
}

export function TextButton({ title, onPress, color }: { title: string; onPress: () => void; color?: string }) {
  const c = useColors();
  return (
    <Pressable accessibilityRole="button" onPress={onPress} hitSlop={10} style={{ minHeight: 44, justifyContent: "center" }}>
      <T color={color ?? c.tint}>{title}</T>
    </Pressable>
  );
}

export function QtyStepper({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  const c = useColors();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", height: 36, borderRadius: 18, backgroundColor: c.stepper }}>
      <Pressable accessibilityLabel="פחות" onPress={() => onChange(value - 1)} style={styles.stepBtn}>
        <Minus size={18} color={c.tint} />
      </Pressable>
      <T variant="headline" ltr style={{ minWidth: 20, textAlign: "center" }}>
        {value}
      </T>
      <Pressable accessibilityLabel="עוד" onPress={() => onChange(value + 1)} style={styles.stepBtn}>
        <Plus size={18} color={c.tint} />
      </Pressable>
    </View>
  );
}

export function Banner({ tone, children }: { tone: "warning" | "critical"; children: React.ReactNode }) {
  const c = useColors();
  const color = tone === "warning" ? c.warning : c.critical;
  return (
    <View style={{ backgroundColor: color + "1F", borderRadius: radius.inner, padding: space.m }}>
      <T variant="subheadline">{children}</T>
    </View>
  );
}

export function SectionTitle({ children }: { children: React.ReactNode }) {
  const c = useColors();
  return (
    <T variant="footnote" color={c.textSecondary} style={{ marginHorizontal: space.l, marginTop: space.xxl, marginBottom: space.s }}>
      {children}
    </T>
  );
}

const styles = StyleSheet.create({
  stepBtn: { width: 44, height: 36, alignItems: "center", justifyContent: "center" },
});
