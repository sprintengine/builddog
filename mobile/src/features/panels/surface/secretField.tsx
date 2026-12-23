import { useState } from "react";
import { StyleSheet, Text, TextInput, View } from "react-native";

import type { ComponentNode } from "../../../../../packages/extension-sdk/src/components/tree";
import { copy } from "../../../../../src/shared/copy";
import { PrimaryButton } from "../../../components/PrimaryButton";
import { SECRET_TEXT_INPUT_PROPS } from "../../../components/secretTextInput";
import { useTheme } from "../../../theme/ThemeProvider";
import { space, typography } from "../../../theme/tokens";
import { callbackOf } from "../panelLogic";
import { usePanelView } from "./context";
import { Labelled, controlStyles, useInputLook } from "./controls";

// A panel's SecretField: a box for a password or an API key that saves into
// the extension's own secrets, as the desktop draws it (componentsSecret.tsx).
// What is typed goes to the extension's BuildDog by a method of its own and is
// then gone from here. It is never an edit, so the panel cannot see it, and
// the line under the box names the same sites that are sent with the value.

const t = copy.extensions.secretField;

export function SecretFieldView({ node }: { node: ComponentNode; path: string }) {
  const { colors } = useTheme();
  const view = usePanelView();
  const [typed, setTyped] = useState("");
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const { label, name, placeholder, saved } = node.props;
  const disabled = node.props.disabled === true;
  const sites = node.props.sites as string[];
  const callback = callbackOf(node.props.onSaved);
  const save = view.saveSecret;
  const still = disabled || view.inert || !callback;
  const look = useInputLook(problem !== null, disabled);

  const send = async () => {
    if (!save || !callback || still || saving || !typed.trim()) return;
    setSaving(true);
    setProblem(null);
    const outcome = await save(callback, { name: String(name), sites, value: typed.trim() });
    setSaving(false);
    if (outcome.ok) setTyped("");
    else setProblem(outcome.message ?? t.notSaved);
  };

  return (
    <Labelled label={String(label ?? "")} hidden={false}>
      {save ? (
        <View style={styles.row}>
          <TextInput
            {...SECRET_TEXT_INPUT_PROPS}
            accessibilityLabel={String(label ?? "")}
            accessibilityState={{ disabled }}
            editable={!disabled && !view.inert && !saving}
            onChangeText={(next) => {
              setTyped(next);
              setProblem(null);
            }}
            onSubmitEditing={() => void send()}
            placeholder={saved === true ? t.saved : typeof placeholder === "string" ? placeholder : undefined}
            placeholderTextColor={colors.textSubtle}
            returnKeyType="done"
            style={[controlStyles.input, look, styles.box]}
            value={typed}
          />
          <PrimaryButton variant="secondary" label={t.save} disabled={still || saving || !typed.trim()} onPress={() => void send()} />
        </View>
      ) : null}
      <Text
        accessibilityLiveRegion={problem ? "polite" : "none"}
        style={[typography.meta, { color: problem ? colors.toneError : colors.textMuted }]}
      >
        {problem ?? (save ? t.onlySentTo(sites.map((site) => site.replace(/^https:\/\//u, ""))) : t.needsUpdate)}
      </Text>
    </Labelled>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: space.sm },
  box: { flex: 1, minWidth: 0 },
});
