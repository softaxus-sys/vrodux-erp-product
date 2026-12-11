import { useMemo, useState } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { Feather } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  useDismissNotification,
  useMarkAllNotificationsRead,
  useMarkNotificationRead,
  useMyNotifications,
} from "@/hooks/use-notifications";
import { ErrorState, LoadingState } from "@/components/ui";
import { fontSize, fontWeight, radius, spacing, useAppTheme, type AppColors } from "@/theme";
import type { AppNotificationDto } from "@/types/notifications";
import { notificationTarget, type NotificationTarget } from "@/navigation/notification-links";

const TYPE_ICON: Record<string, keyof typeof Feather.glyphMap> = {
  mention: "at-sign",
  success: "check-circle",
  warning: "alert-triangle",
  error: "alert-circle",
  info: "info",
};

/**
 * Presented as a modal from the header bell (see RootNavigator.tsx), the same pattern as the AI
 * assistant. Reads the shared, gateway-hosted cross-module feed (`GET /api/notifications`) -- every
 * module's trigger writes here now (CRM lead/opportunity/account assignment, HR leave/payroll,
 * Purchase requisitions, Project issue assignment, inbound portal leads, ...), not only the CRM lead
 * pipeline this screen used to be limited to. The Expo push-tap path (`RootNavigator.tsx`) is
 * separate and still lead-specific -- see Mobile/README.md's Push Notifications section.
 */
export default function NotificationsScreen({
  onClose,
  onOpen,
}: {
  onClose: () => void;
  /** Goes to the screen the alert is about. Returns false when this session has no such screen. */
  onOpen: (target: NotificationTarget) => boolean;
}) {
  const { colors } = useAppTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  // Same fix as AiAssistantScreen -- a raw RN <Modal> gets no safe-area handling of its own, and
  // `presentationStyle="pageSheet"` is iOS-only, so without this the header (and its only close
  // button) renders under the status bar on Android.
  const insets = useSafeAreaInsets();
  const { data, isLoading, isError, refetch, isRefetching } = useMyNotifications();
  const markRead = useMarkNotificationRead();
  const markAllRead = useMarkAllNotificationsRead();
  const dismiss = useDismissNotification();

  // An alert with nowhere to go on the phone (or whose access was revoked) opens in full instead.
  const [expanded, setExpanded] = useState<string | null>(null);

  function handlePress(n: AppNotificationDto) {
    if (!n.read) markRead.mutate(n.id);
    const target = notificationTarget(n);
    if (target && onOpen(target)) return;
    setExpanded((cur) => (cur === n.id ? null : n.id));
  }

  return (
    <View style={styles.flex}>
      <View style={[styles.header, { paddingTop: insets.top + spacing.md }]}>
        <Text style={styles.headerTitle}>Notifications</Text>
        <View style={styles.headerActions}>
          {data && data.unreadCount > 0 && (
            <Pressable style={styles.headerButton} onPress={() => markAllRead.mutate()} hitSlop={8}>
              <Text style={styles.markAllText}>Mark all read</Text>
            </Pressable>
          )}
          <Pressable style={styles.headerButton} onPress={onClose} hitSlop={8}>
            <Feather name="x" size={18} color={colors.mutedForeground} />
          </Pressable>
        </View>
      </View>

      {isLoading ? (
        <LoadingState />
      ) : isError ? (
        <ErrorState message="Couldn't load notifications." onRetry={refetch} />
      ) : !data || data.items.length === 0 ? (
        <View style={styles.empty}>
          <Feather name="bell-off" size={28} color={colors.subtleForeground} />
          <Text style={styles.emptyText}>Nothing here yet.</Text>
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={[styles.list, { paddingBottom: spacing.lg + insets.bottom }]}
          refreshControl={<RefreshControl refreshing={isRefetching} onRefresh={refetch} />}
        >
          {data.items.map((n) => {
            const target = notificationTarget(n);
            const open = expanded === n.id;
            return (
            <Pressable
              key={n.id}
              style={[styles.row, !n.read && styles.rowUnread]}
              onPress={() => handlePress(n)}
            >
              <View style={[styles.iconWrap, !n.read && styles.iconWrapUnread]}>
                <Feather
                  name={TYPE_ICON[n.type] ?? "bell"}
                  size={15}
                  color={n.read ? colors.subtleForeground : colors.primary}
                />
              </View>
              <View style={styles.rowBody}>
                <Text style={styles.rowTitle} numberOfLines={open ? undefined : 2}>{n.title}</Text>
                {!!n.message && <Text style={styles.rowMessage} numberOfLines={open ? undefined : 2}>{n.message}</Text>}
                <Text style={styles.rowDate}>{new Date(n.createdAt).toLocaleString()}</Text>
                {target ? (
                  <Text style={styles.rowAction}>{target.label} ›</Text>
                ) : open ? (
                  <Text style={styles.rowDate}>This one opens on the web app.</Text>
                ) : null}
              </View>
              {!n.read && <View style={styles.unreadDot} />}
              {/* Stops propagation implicitly -- a nested Pressable swallows the tap before the
                  row's own onPress (which would mark-read / navigate) sees it. */}
              <Pressable
                hitSlop={8}
                style={styles.dismissButton}
                onPress={() => dismiss.mutate(n.id)}
              >
                <Feather name="x" size={13} color={colors.subtleForeground} />
              </Pressable>
            </Pressable>
            );
          })}
        </ScrollView>
      )}
    </View>
  );
}

function createStyles(colors: AppColors) {
  return StyleSheet.create({
    flex: { flex: 1, backgroundColor: colors.background },
    header: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: spacing.lg,
      paddingVertical: spacing.md,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
      backgroundColor: colors.card,
    },
    headerTitle: { fontSize: fontSize.md, fontWeight: fontWeight.semibold, color: colors.foreground },
    headerActions: { flexDirection: "row", alignItems: "center", gap: spacing.md },
    headerButton: { padding: spacing.xs },
    rowAction: { fontSize: fontSize.sm, fontWeight: fontWeight.semibold, color: colors.primary, marginTop: 2 },
    markAllText: { fontSize: fontSize.sm, fontWeight: fontWeight.medium, color: colors.primary },

    list: { padding: spacing.lg, gap: spacing.sm },
    row: {
      flexDirection: "row",
      gap: spacing.sm,
      padding: spacing.md,
      borderRadius: radius.lg,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.card,
      alignItems: "flex-start",
    },
    rowUnread: { backgroundColor: colors.primaryLight, borderColor: colors.primary },
    iconWrap: {
      width: 30, height: 30, borderRadius: radius.full,
      alignItems: "center", justifyContent: "center",
      backgroundColor: colors.muted,
    },
    iconWrapUnread: { backgroundColor: colors.card },
    rowBody: { flex: 1, gap: 2 },
    rowTitle: { fontSize: fontSize.sm, fontWeight: fontWeight.semibold, color: colors.foreground },
    rowMessage: { fontSize: fontSize.sm, color: colors.mutedForeground },
    rowDate: { fontSize: fontSize.xs, color: colors.subtleForeground, marginTop: 2 },
    unreadDot: { width: 8, height: 8, borderRadius: radius.full, backgroundColor: colors.primary, marginTop: 4 },
    dismissButton: { padding: 4, marginLeft: 2, marginTop: -2 },

    empty: { flex: 1, alignItems: "center", justifyContent: "center", gap: spacing.sm },
    emptyText: { fontSize: fontSize.sm, color: colors.subtleForeground },
  });
}
