import { useEffect, useMemo, useState } from "react";
import { Linking, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useConvertLead, useLead, useSetLeadStatus } from "@/hooks/use-leads";
import { useActivities } from "@/hooks/use-activities";
import { useLeadAssignments } from "@/hooks/use-crm-extra";
import { ActivityComposer, ActivityRow } from "@/components/crm/ActivityParts";
import { buildLeadSummary, cleanPhone, formatCompactValue, leadHeat, urgencyLabel } from "@/lib/crm-helpers";
import { useAuthStore } from "@/store/auth.store";
import { LEAD_STATUS_LABELS, NEXT_STATUSES } from "@/types/crm";
import type { ActivityType } from "@/types/crm";
import { hasPermission } from "@/store/auth.store";
import { CRM_LEADS_EDIT } from "@/lib/crm.api";
import { useHeaderActions } from "@/components/forms/useHeaderAction";
import { Badge, Button, Chip, ErrorState, LoadingState, SectionCard, Stat } from "@/components/ui";
import { fontSize, fontWeight, radius, spacing, useAppTheme, type AppColors } from "@/theme";
import type { LeadsStackParamList } from "@/navigation/types";

type Props = NativeStackScreenProps<LeadsStackParamList, "LeadDetail">;

export default function LeadDetailScreen({ route, navigation }: Props) {
  const { colors } = useAppTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const { leadId, leadName } = route.params;
  useEffect(() => {
    navigation.setOptions({ headerTitle: leadName });
  }, [navigation, leadName]);

  const canEditLead = hasPermission(...CRM_LEADS_EDIT);
  useHeaderActions(navigation, [
    { label: "Reassign", icon: "user-check", enabled: canEditLead, onPress: () => navigation.navigate("LeadReassign", { leadId, leadName }) },
    { label: "Edit", icon: "edit-2", enabled: canEditLead, onPress: () => navigation.navigate("LeadForm", { leadId }) },
  ]);

  const lead = useLead(leadId);
  const activities = useActivities("lead", leadId);
  const assignments = useLeadAssignments(leadId);
  const setStatus = useSetLeadStatus();
  const convertLead = useConvertLead();

  const [confirmingStatus, setConfirmingStatus] = useState<string | null>(null);
  const [converting, setConverting] = useState(false);
  const [dealTitle, setDealTitle] = useState("");
  const [dealValue, setDealValue] = useState("");
  const [converted, setConverted] = useState(false);

  if (lead.isLoading || !lead.data) {
    return <LoadingState />;
  }
  if (lead.isError) {
    return <ErrorState message="Could not load this lead." onRetry={() => lead.refetch()} />;
  }

  const l = lead.data;
  const heat = leadHeat(l.score);
  const urgency = urgencyLabel(l.purchaseUrgency);
  const nextStatuses = NEXT_STATUSES[l.status] ?? [];
  const phone = cleanPhone(l.phone);
  const whatsapp = cleanPhone(l.whatsApp || l.phone);
  // Convert is only offered pre-conversion -- convertedDealStage means it already happened.
  // Changing status, converting and logging activity all need an edit tier on leads (the server refuses
  // anyone without one), so a view-only role is not offered buttons that can only fail.
  const canConvert = canEditLead && !l.convertedDealStage && (l.status === "qualified" || l.status === "contacted");

  function submitStatus(status: string) {
    setStatus.mutate({ id: l.id, status });
    setConfirmingStatus(null);
  }


  function openConvert() {
    setDealTitle(`${l.company || l.fullName} — Opportunity`);
    setDealValue(l.estimatedValue > 0 ? String(l.estimatedValue) : "");
    setConverting(true);
  }

  function submitConvert() {
    const value = Number(dealValue);
    convertLead.mutate(
      {
        id: l.id,
        body: {
          dealTitle: dealTitle.trim() || undefined,
          dealValue: Number.isFinite(value) && value > 0 ? value : undefined,
        },
      },
      {
        onSuccess: () => {
          setConverting(false);
          setConverted(true);
        },
      }
    );
  }

  return (
    <ScrollView contentContainerStyle={styles.container}>
      {/* Header */}
      <View style={styles.header}>
        <Text style={styles.name}>
          {heat.emoji} {l.fullName}
        </Text>
        {l.title || l.company ? (
          <Text style={styles.subtitle}>{[l.title, l.company].filter(Boolean).join(" @ ")}</Text>
        ) : null}
        <View style={styles.statsRow}>
          <Stat label="Heat" value={`${heat.label} (${l.score})`} />
          <Stat label="Value" value={formatCompactValue(l.estimatedValue, l.currency)} tone="primary" />
          <Stat label="Status" value={LEAD_STATUS_LABELS[l.status]} />
        </View>
      </View>

      {/* Contact actions */}
      <View style={styles.actionsRow}>
        <Button icon="phone" label="Call" variant="outline" disabled={!phone} onPress={() => Linking.openURL(`tel:${phone}`)} fullWidth style={styles.actionButton} />
        <Button
          icon="message-circle"
          label="WhatsApp"
          variant="outline"
          disabled={!whatsapp}
          onPress={() => Linking.openURL(`https://wa.me/${whatsapp.replace(/^\+/, "")}`)}
          fullWidth
          style={styles.actionButton}
        />
        <Button icon="mail" label="Email" variant="outline" disabled={!l.email} onPress={() => Linking.openURL(`mailto:${l.email}`)} fullWidth style={styles.actionButton} />
      </View>

      {/* Requirements */}
      <SectionCard title="Requirements">
        <Text style={styles.bodyText}>{buildLeadSummary(l)}</Text>
        {urgency ? <Badge label={`Planning to buy: ${urgency}`} tone="warning" dot={false} /> : null}
        {l.message ? <Text style={styles.notes}>{l.message.trim()}</Text> : null}
      </SectionCard>

      {/* Convert to deal */}
      {l.convertedDealStage ? (
        <SectionCard title="Converted">
          <Text style={styles.bodyText}>
            This lead became an opportunity (stage: {l.convertedDealStage}). Find it in the Pipeline tab.
          </Text>
        </SectionCard>
      ) : converted ? (
        <SectionCard title="Converted">
          <Text style={styles.bodyText}>Opportunity created. View it in the Pipeline tab.</Text>
        </SectionCard>
      ) : canConvert ? (
        <SectionCard title="Convert to opportunity">
          {converting ? (
            <View style={styles.formGap}>
              <TextInput style={styles.input} placeholder="Deal title" placeholderTextColor={colors.subtleForeground} value={dealTitle} onChangeText={setDealTitle} />
              <TextInput
                style={styles.input}
                placeholder="Estimated value (optional)"
                placeholderTextColor={colors.subtleForeground}
                keyboardType="numeric"
                value={dealValue}
                onChangeText={setDealValue}
              />
              <View style={styles.buttonsRow}>
                <Button label={convertLead.isPending ? "Converting..." : "Create opportunity"} onPress={submitConvert} disabled={convertLead.isPending} />
                <Button label="Cancel" variant="ghost" onPress={() => setConverting(false)} />
              </View>
              {convertLead.isError ? <Text style={styles.errorText}>Could not convert this lead.</Text> : null}
            </View>
          ) : (
            <Button label="Convert to opportunity" icon="arrow-up-right" onPress={openConvert} />
          )}
        </SectionCard>
      ) : null}

      {/* Status */}
      {canEditLead && nextStatuses.length > 0 ? (
        <SectionCard title="Move status">
          <View style={styles.chipRow}>
            {nextStatuses.map((s) =>
              confirmingStatus === s ? (
                <View key={s} style={styles.confirmRow}>
                  <Text style={styles.confirmText}>Mark as {LEAD_STATUS_LABELS[s]}?</Text>
                  <Button label="Confirm" size="sm" variant={s === "lost" ? "destructive" : "primary"} onPress={() => submitStatus(s)} />
                  <Button label="Cancel" size="sm" variant="ghost" onPress={() => setConfirmingStatus(null)} />
                </View>
              ) : (
                <Chip key={s} label={LEAD_STATUS_LABELS[s]} onPress={() => setConfirmingStatus(s)} />
              )
            )}
          </View>
          {setStatus.isError ? <Text style={styles.errorText}>Could not change the status. You may not have access to this lead.</Text> : null}
        </SectionCard>
      ) : null}

      {/* Log activity */}
      {canEditLead ? (
        <SectionCard title="Log activity">
          <ActivityComposer relatedToType="lead" relatedToId={l.id} relatedToName={l.fullName} />
        </SectionCard>
      ) : null}

      {/* Activity feed */}
      <SectionCard title="Recent activity">
        {activities.isLoading ? (
          <LoadingState size="small" />
        ) : !activities.data || activities.data.length === 0 ? (
          <Text style={styles.notes}>Nothing logged yet.</Text>
        ) : (
          activities.data.map((a) => <ActivityRow key={a.id} a={a} />)
        )}
      </SectionCard>

      {/* Who has handled this lead */}
      <SectionCard title="Assignment history">
        {assignments.isLoading ? (
          <LoadingState size="small" />
        ) : (assignments.data ?? []).length === 0 ? (
          <Text style={styles.notes}>No handovers recorded.</Text>
        ) : (
          (assignments.data ?? []).map((h) => (
            <View key={h.id} style={styles.activityRow}>
              <Text style={styles.activitySubject}>
                {h.fromUserName ? `${h.fromUserName} → ${h.toUserName}` : `Assigned to ${h.toUserName}`}
              </Text>
              {h.note ? <Text style={styles.notes}>{h.note}</Text> : null}
              <Text style={styles.activityDate}>
                {h.assignedByName ? `By ${h.assignedByName} · ` : ""}{new Date(h.createdAt).toLocaleString()}
              </Text>
            </View>
          ))
        )}
      </SectionCard>
    </ScrollView>
  );
}

function createStyles(colors: AppColors) {
  return StyleSheet.create({
    container: { padding: spacing.lg, gap: spacing.lg },

    header: { gap: spacing.xs },
    name: { fontSize: fontSize.xxl, fontWeight: fontWeight.bold, color: colors.foreground },
    subtitle: { fontSize: fontSize.md, color: colors.mutedForeground },
    statsRow: { flexDirection: "row", gap: spacing.xxl, marginTop: spacing.sm },

    actionsRow: { flexDirection: "row", gap: spacing.sm },
    actionButton: { flex: 1, paddingHorizontal: spacing.sm },

    bodyText: { fontSize: fontSize.lg, color: colors.foreground },
    notes: { fontSize: fontSize.base, color: colors.mutedForeground, fontStyle: "italic" },

    chipRow: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },

    confirmRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm + 2 },
    confirmText: { fontSize: fontSize.base, color: colors.foreground },

    formGap: { gap: spacing.sm + 2 },
    input: {
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: radius.md,
      padding: spacing.sm + 2,
      backgroundColor: colors.card,
      fontSize: fontSize.md,
      color: colors.foreground,
    },
    multiline: { minHeight: 44, textAlignVertical: "top" },
    buttonsRow: { flexDirection: "row", alignItems: "center", gap: spacing.md },
    errorText: { color: colors.destructive, fontSize: fontSize.sm },

    activityRow: { borderTopWidth: 1, borderTopColor: colors.border, paddingTop: spacing.sm, marginTop: spacing.xs, gap: 2 },
    activitySubject: { fontSize: fontSize.md, fontWeight: fontWeight.semibold, color: colors.foreground },
    activityDate: { fontSize: fontSize.xs, color: colors.subtleForeground },
  });
}
