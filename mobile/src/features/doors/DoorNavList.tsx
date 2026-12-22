import { useState } from "react";
import { ScrollView, StyleSheet, View } from "react-native";

import { BottomSheet } from "../../components/BottomSheet";
import { Card, CardRow } from "../../components/Card";
import { iconSize, PlusIcon } from "../../components/glyphs";
import { useListContentStyle } from "../../components/Screen";
import { SettingsGroupLabel } from "../../components/SettingsRow";
import { SheetOption } from "../../components/SheetOption";
import { StackedBar } from "../../components/StackedBar";
import { SkeletonRows } from "../../components/Skeleton";
import { useThemedStyles } from "../../theme/ThemeProvider";
import { space } from "../../theme/tokens";
import { doorNavGroups, doorNavShare, type DoorNav, type DoorNavItem } from "./doorLogic";

/**
 * A door's navigation, as the desktop draws it in the window's sidebar: the
 * rows that the door's frame set, under their headings, with the row that
 * makes a new one first. A press on a row selects it in the door, and a long
 * press opens the row's menu. Until the frame has set a list, and the phone
 * kept none from the last time, the rows are placeholders. In a list that is
 * joined from several machines, the rows of a machine that is away are dimmed
 * and take no press.
 */
export function DoorNavList({
  nav,
  loadingLabel,
  onSelect,
  onCreate,
  onMenu,
}: {
  nav: DoorNav | null;
  loadingLabel: string;
  onSelect: (id: string) => void;
  onCreate: () => void;
  onMenu: (id: string, action: string) => void;
}) {
  const styles = useThemedStyles(createStyles);
  const contentStyle = useListContentStyle();
  const [menuRow, setMenuRow] = useState<DoorNavItem | null>(null);

  if (!nav) return <SkeletonRows label={loadingLabel} />;
  const groups = doorNavGroups(nav.items);
  return (
    <>
      <ScrollView contentContainerStyle={contentStyle}>
        {nav.create ? (
          <Card variant="list">
            <CardRow first leading={<PlusIcon size={iconSize.md} tone="textMuted" />} onPress={onCreate} title={nav.create.label} />
          </Card>
        ) : null}
        {groups.map((group) => (
          <View key={group.section ?? ""} style={styles.group}>
            {group.section ? <SettingsGroupLabel>{group.section}</SettingsGroupLabel> : null}
            <Card variant="list">
              {group.items.map((item, index) => (
                <CardRow
                  disabled={item.away === true}
                  first={index === 0}
                  key={item.id}
                  accessibilityLabel={doorNavShare(item) ? [item.label, item.detail ?? doorNavShare(item)].join(", ") : undefined}
                  meta={
                    item.progress && doorNavShare(item) ? (
                      <View style={styles.bar}>
                        <StackedBar {...item.progress} />
                      </View>
                    ) : (
                      item.detail
                    )
                  }
                  onLongPress={item.menu && !item.away ? () => setMenuRow(item) : undefined}
                  onPress={() => onSelect(item.id)}
                  selected={item.id === nav.selected}
                  title={item.label}
                  trailing={doorNavShare(item)}
                />
              ))}
            </Card>
          </View>
        ))}
      </ScrollView>
      <BottomSheet onClose={() => setMenuRow(null)} title={menuRow?.label ?? ""} visible={menuRow !== null}>
        {(menuRow?.menu ?? []).map((action) => (
          <SheetOption
            danger={action.danger}
            key={action.id}
            label={action.label}
            onPress={() => {
              const row = menuRow;
              setMenuRow(null);
              if (row) onMenu(row.id, action.id);
            }}
          />
        ))}
      </BottomSheet>
    </>
  );
}

const createStyles = () =>
  StyleSheet.create({
    bar: {
      paddingTop: space.xs,
    },
    group: {
      gap: space.xs,
      paddingTop: space.sm,
    },
  });
