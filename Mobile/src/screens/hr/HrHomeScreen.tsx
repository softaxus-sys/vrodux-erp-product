import { useMemo, useState } from "react";
import { ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { Feather } from "@expo/vector-icons";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useAttendanceToday, useCheckIn, useCheckOut, useMyProfile } from "@/hooks/use-hr-self";
import { hasModuleAccess, hasPermission } from "@/store/auth.store";
import { HR_SELF_ATTENDANCE, HR_SELF_LEAVE, HR_SELF_PAYSLIP, HR_SELF_VIEW } from "@/lib/hr.api";
import { HR_EMPLOYEES_VIEW } from "@/lib/hr-directory.api";
import { HR_RECRUITMENT_VIEW } from "@/lib/hr-recruitment.api";
import { HR_PERFORMANCE_VIEW } from "@/lib/hr-performance.api";
import { ApiError } from "@/lib/api-client";
import { NOT_LINKED_ERROR_CODE } from "@/types/hr";
import { Badge, Button, Card, LoadingState, MenuCard } from "@/components/ui";
import { fontSize, fontWeight, radius, spacing, useAppTheme, type AppColors } from "@/theme";
import type { HrStackParamList } from "@/navigation/types";

type Props = NativeStackScreenProps<HrStackParamList, "HrHome">;

export default function HrHomeScreen({ navigation }: Props) {
  const { colors } = useAppTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const canViewProfile = hasPermission(HR_SELF_VIEW);
  const canAttendance = hasPermission(HR_SELF_ATTENDANCE);
  const canLeave = hasPermission(HR_SELF_LEAVE);
  const canPayslip = hasPermission(HR_SELF_PAYSLIP);
  // Directory access (viewing OTHER employees/departments) is independent of self-service --
  // a manager can hold this without their own login being linked to an employee record, and
  // must not lose it just because the self-service section below can't load.
  const canViewEmployees = hasModuleAccess("hr") && hasPermission(HR_EMPLOYEES_VIEW);
  const canRecruitment = hasModuleAccess("hr") && hasPermission(HR_RECRUITMENT_VIEW);
  const canPerformance = hasModuleAccess("hr") && hasPermission(HR_PERFORMANCE_VIEW);

  const profile = useMyProfile();
  const today = useAttendanceToday();
  const checkIn = useCheckIn();
  const checkOut = useCheckOut();
  // Staff often work away from the office (sites, client offices), so they say where.
  const [location, setLocation] = useState("");

  const notLinked =
    profile.isError && profile.error instanceof ApiError && profile.error.errorCode === NOT_LINKED_ERROR_CODE;

  if (notLinked && !canViewEmployees && !canRecruitment && !canPerformance) {
    return (
      <View style={styles.centered}>
        <View style={styles.notLinkedIcon}>
          <Feather name="user-x" size={22} color={colors.subtleForeground} />
        </View>
        <Text style={styles.notLinkedTitle}>Not linked yet</Text>
        <Text style={styles.notLinkedText}>
          Your login is not linked to an employee record. Ask HR to link your account, then come back here.
        </Text>
      </View>
    );
  }

  return (
    <ScrollView contentContainerStyle={styles.container}>
      {notLinked ? (
        <View style={styles.notLinkedBanner}>
          <Feather name="info" size={14} color={colors.mutedForeground} />
          <Text style={styles.notLinkedBannerText}>Your login isn't linked to an employee record yet -- self-service is unavailable until it is.</Text>
        </View>
      ) : canViewProfile ? (
        profile.isLoading ? (
          <LoadingState size="small" />
        ) : profile.data ? (
          <View style={styles.profileCard}>
            <View style={styles.avatar}>
              <Text style={styles.avatarText}>{initials(profile.data.fullName)}</Text>
            </View>
            <View style={styles.profileText}>
              <Text style={styles.name}>{profile.data.fullName}</Text>
              <Text style={styles.subtitle}>
                {[profile.data.jobTitle, profile.data.departmentName].filter(Boolean).join(" · ") || profile.data.employeeNumber}
              </Text>
            </View>
          </View>
        ) : null
      ) : null}

      {canAttendance && !notLinked ? (
        <Card style={styles.todayCard}>
          <View style={styles.todayHeaderRow}>
            <Text style={styles.todayLabel}>Today</Text>
            {today.data?.lateMinutes != null ? (
              <Badge label={today.data.lateMinutes > 0 ? `Late ${today.data.lateMinutes}m` : "On time"} tone={today.data.lateMinutes > 0 ? "warning" : "success"} />
            ) : null}
          </View>
          {today.isLoading ? (
            <LoadingState size="small" />
          ) : (
            <>
              <View style={styles.todayRow}>
                <TodayStat label="Check in" value={today.data?.checkIn ?? "—"} />
                <TodayStat label="Check out" value={today.data?.checkOut ?? "—"} />
              </View>
              {today.data?.checkInLocation || today.data?.checkOutLocation ? (
                <Text style={styles.locationText}>
                  {[today.data?.checkInLocation, today.data?.checkOutLocation].filter(Boolean).join(" → ")}
                </Text>
              ) : null}
              {!today.data?.checkOut ? (
                <TextInput
                  style={styles.locationInput}
                  value={location}
                  onChangeText={setLocation}
                  maxLength={300}
                  placeholder="Your location (e.g. office, site, client)"
                  placeholderTextColor={colors.subtleForeground}
                />
              ) : null}
              <View style={styles.todayButtons}>
                <Button
                  label={checkIn.isPending ? "..." : "Check In"}
                  icon="log-in"
                  onPress={() => checkIn.mutate(location, { onSuccess: () => setLocation("") })}
                  disabled={Boolean(today.data?.checkIn) || checkIn.isPending}
                  fullWidth
                  style={styles.todayButton}
                />
                <Button
                  label={checkOut.isPending ? "..." : "Check Out"}
                  icon="log-out"
                  variant="secondary"
                  onPress={() => checkOut.mutate(location, { onSuccess: () => setLocation("") })}
                  disabled={!today.data?.checkIn || Boolean(today.data?.checkOut) || checkOut.isPending}
                  fullWidth
                  style={styles.todayButton}
                />
              </View>
              {(checkIn.isError || checkOut.isError) && (
                <Text style={styles.errorText}>Could not record that. Try again.</Text>
              )}
            </>
          )}
        </Card>
      ) : null}

      {!notLinked && (canAttendance || canLeave || canPayslip) ? (
        <View style={styles.menu}>
          {canAttendance ? (
            <MenuCard icon="calendar" title="Attendance" subtitle="History and check-in/out" onPress={() => navigation.navigate("Attendance")} />
          ) : null}
          {canLeave ? (
            <MenuCard icon="sun" title="Leave" subtitle="Balances and requests" tint={colors.info} onPress={() => navigation.navigate("Leave")} />
          ) : null}
          {canPayslip ? (
            <MenuCard icon="file-text" title="Payslips" subtitle="Salary history" tint={colors.success} onPress={() => navigation.navigate("Payslips")} />
          ) : null}
        </View>
      ) : null}

      {canViewEmployees ? (
        <View style={styles.menu}>
          <Text style={styles.sectionLabel}>Directory</Text>
          <MenuCard icon="users" title="Employees" subtitle="Company-wide directory" tint={colors.primary} onPress={() => navigation.navigate("EmployeesList")} />
          <MenuCard icon="briefcase" title="Departments" subtitle="Teams and headcount" tint={colors.mutedForeground} onPress={() => navigation.navigate("DepartmentsList")} />
        </View>
      ) : null}

      {canRecruitment || canPerformance ? (
        <View style={styles.menu}>
          <Text style={styles.sectionLabel}>Management</Text>
          {canRecruitment ? (
            <MenuCard icon="user-plus" title="Recruitment" subtitle="Job postings and applicants" tint={colors.success} onPress={() => navigation.navigate("JobPostingsList")} />
          ) : null}
          {canPerformance ? (
            <MenuCard icon="award" title="Performance" subtitle="Reviews and goals" tint={colors.warning} onPress={() => navigation.navigate("PerformanceReviewsList")} />
          ) : null}
        </View>
      ) : null}
    </ScrollView>
  );
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? "")).toUpperCase() || "?";
}

function TodayStat({ label, value }: { label: string; value: string }) {
  const { colors } = useAppTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  return (
    <View>
      <Text style={styles.todayStatLabel}>{label}</Text>
      <Text style={styles.todayStatValue}>{value}</Text>
    </View>
  );
}

function createStyles(colors: AppColors) {
  return StyleSheet.create({
    container: { padding: spacing.lg, gap: spacing.lg },
    centered: { flex: 1, alignItems: "center", justifyContent: "center", padding: spacing.xxl, gap: spacing.sm },
    notLinkedIcon: { width: 48, height: 48, borderRadius: 24, backgroundColor: colors.muted, alignItems: "center", justifyContent: "center", marginBottom: spacing.xs },
    notLinkedTitle: { fontSize: fontSize.lg, fontWeight: fontWeight.bold, color: colors.foreground },
    notLinkedText: { fontSize: fontSize.md, color: colors.mutedForeground, textAlign: "center" },
    notLinkedBanner: { flexDirection: "row", alignItems: "center", gap: spacing.sm, backgroundColor: colors.muted, borderRadius: 10, padding: spacing.md },
    notLinkedBannerText: { flex: 1, fontSize: fontSize.sm, color: colors.mutedForeground },

    sectionLabel: { fontSize: fontSize.sm, fontWeight: fontWeight.bold, color: colors.mutedForeground, textTransform: "uppercase", letterSpacing: 0.4, marginBottom: spacing.xs },

    profileCard: { flexDirection: "row", alignItems: "center", gap: spacing.md, paddingHorizontal: spacing.xs },
    avatar: {
      width: 52,
      height: 52,
      borderRadius: 26,
      backgroundColor: colors.primary,
      alignItems: "center",
      justifyContent: "center",
    },
    avatarText: { color: colors.onPrimary, fontSize: fontSize.lg, fontWeight: fontWeight.bold },
    profileText: { flex: 1 },
    name: { fontSize: fontSize.xxl, fontWeight: fontWeight.bold, color: colors.foreground },
    subtitle: { fontSize: fontSize.md, color: colors.mutedForeground, marginTop: 2 },

    todayCard: { gap: spacing.sm },
    todayHeaderRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
    todayLabel: { fontSize: fontSize.sm, fontWeight: fontWeight.bold, color: colors.mutedForeground, textTransform: "uppercase", letterSpacing: 0.4 },
    todayRow: { flexDirection: "row", gap: spacing.xxxl },
    todayStatLabel: { fontSize: fontSize.xs, color: colors.subtleForeground, textTransform: "uppercase" },
    todayStatValue: { fontSize: fontSize.xl, fontWeight: fontWeight.bold, color: colors.foreground, marginTop: 2 },
    todayButtons: { flexDirection: "row", gap: spacing.sm, marginTop: spacing.xs },
    todayButton: { flex: 1 },
    errorText: { color: colors.destructive, fontSize: fontSize.sm },
    locationText: { color: colors.mutedForeground, fontSize: fontSize.sm, marginTop: spacing.xs },
    locationInput: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, fontSize: fontSize.base, color: colors.foreground, backgroundColor: colors.background, marginTop: spacing.sm },

    menu: { gap: spacing.sm + 2 },
  });
}
