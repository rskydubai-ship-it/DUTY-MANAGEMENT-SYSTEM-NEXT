import {
  pgTable,
  serial,
  text,
  integer,
  boolean,
  numeric,
  timestamp,
  uniqueIndex,
  index,
} from "drizzle-orm/pg-core";

// 1. Employees (Master Employee Registry — soft deactivation only)
export const employees = pgTable(
  "employees",
  {
    id: serial("id").primaryKey(),
    spNumber: text("sp_number").notNull().unique(),
    fullName: text("full_name").notNull(),
    department: text("department").notNull().default("DISPATCH"),
    designation: text("designation").notNull(),
    skillMatrix: text("skill_matrix").notNull().default("UNVERIFIED"), // SKILLED | SEMISKILLED | UNSKILLED | UNVERIFIED
    uanNumber: text("uan_number"),
    esicNumber: text("esic_number"),
    phoneNumber: text("phone_number"),
    defaultShift: text("default_shift").notNull().default("A"), // A | B | C | G | OFF | LEAVE
    profilePhotoUrl: text("profile_photo_url"), // DP ONLY — strictly separate from face_profiles
    isMasterActive: boolean("is_master_active").notNull().default(true),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("employees_sp_number_idx").on(table.spNumber),
    index("employees_active_idx").on(table.isMasterActive),
    index("employees_designation_idx").on(table.designation),
    index("employees_skill_matrix_idx").on(table.skillMatrix),
  ]
);

// 2. UserAccounts (Employee Auth & Registration Lifecycle)
export const userAccounts = pgTable(
  "user_accounts",
  {
    id: serial("id").primaryKey(),
    employeeId: integer("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "restrict" }),
    spNumber: text("sp_number").notNull().unique(),
    phoneNumber: text("phone_number").notNull(),
    passwordHash: text("password_hash").notNull(),
    accountStatus: text("account_status").notNull().default("PENDING_APPROVAL"), // PENDING_APPROVAL | ACTIVE | DEACTIVATED | REJECTED
    approvedBy: text("approved_by"),
    approvedAt: text("approved_at"),
    lastLoginAt: text("last_login_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("user_accounts_sp_number_idx").on(table.spNumber),
    index("user_accounts_status_idx").on(table.accountStatus),
  ]
);

// 3. FaceProfiles (Biometric Reference Photo & Normalized Feature Vector — STRICTLY SEPARATE FROM DP)
export const faceProfiles = pgTable(
  "face_profiles",
  {
    id: serial("id").primaryKey(),
    spNumber: text("sp_number").notNull().unique(),
    employeeId: integer("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "restrict" }),
    referencePhotoData: text("reference_photo_data").notNull(),
    faceDescriptor: text("face_descriptor").notNull(), // JSON float array
    captureDevice: text("capture_device").default("Web / Android Camera"),
    verifiedStatus: text("verified_status").notNull().default("VERIFIED"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [uniqueIndex("face_profiles_sp_number_idx").on(table.spNumber)]
);

// 4. SafetyPasses (Secure Employee Safety Pass Certificates)
export const safetyPasses = pgTable(
  "safety_passes",
  {
    id: serial("id").primaryKey(),
    spNumber: text("sp_number").notNull().unique(),
    employeeId: integer("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "restrict" }),
    passNumber: text("pass_number").notNull(),
    issueDate: text("issue_date").notNull(),
    expiryDate: text("expiry_date").notNull(),
    hazardClearanceLevel: text("hazard_clearance_level").notNull(),
    passImageData: text("pass_image_data").notNull(),
    storageBucket: text("storage_bucket"),
    storagePath: text("storage_path"),
    mimeType: text("mime_type"),
    fileSizeBytes: integer("file_size_bytes"),
    originalFilename: text("original_filename"),
    uploadedVia: text("uploaded_via").notNull().default("SINGLE"),
    expiryDateVerified: boolean("expiry_date_verified").notNull().default(false),
    expirySource: text("expiry_source").notNull().default("UNVERIFIED"),
    uploadedAtIst: text("uploaded_at_ist"),
    issuedByAdmin: text("issued_by_admin").notNull(),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [uniqueIndex("safety_passes_sp_number_idx").on(table.spNumber)]
);

// 5. DutyEntries (Raw IN/OUT Punches & Approval Queue)
export const dutyEntries = pgTable(
  "duty_entries",
  {
    id: serial("id").primaryKey(),
    spNumber: text("sp_number").notNull(),
    employeeId: integer("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "restrict" }),
    employeeName: text("employee_name").notNull(),
    dutyDate: text("duty_date").notNull(), // YYYY-MM-DD in Asia/Kolkata
    shiftCode: text("shift_code").notNull(), // A | B | C | G | OFF | LEAVE
    scheduledTiming: text("scheduled_timing").notNull(),
    scheduledStartTime: text("scheduled_start_time"),
    scheduledEndTime: text("scheduled_end_time"),
    dutyInTime: text("duty_in_time"), // Effective attendance start display (Later of Actual IN, Shift Start)
    dutyInTimestamp: text("duty_in_timestamp"), // Actual punch-in IST display string (audit)
    actualPunchInAt: timestamp("actual_punch_in_at", { withTimezone: true }),
    attendanceStartAt: timestamp("attendance_start_at", { withTimezone: true }),
    dutyInMethod: text("duty_in_method"), // FACE_RECOGNITION | SP_NUMBER_PUNCH | ADMIN_ENTRY
    dutyInFaceScore: text("duty_in_face_score"),
    dutyOutTime: text("duty_out_time"),
    dutyOutTimestamp: text("duty_out_timestamp"),
    actualPunchOutAt: timestamp("actual_punch_out_at", { withTimezone: true }),
    dutyOutMethod: text("duty_out_method"), // FACE_RECOGNITION | SP_NUMBER_PUNCH | AUTO_PUNCH_OUT | ADMIN_ENTRY
    dutyOutFaceScore: text("duty_out_face_score"),
    isAutoPunchOut: boolean("is_auto_punch_out").notNull().default(false),
    autoPunchOutAt: text("auto_punch_out_at"),
    approvalStatus: text("approval_status").notNull().default("PENDING"), // PENDING | APPROVED | REJECTED
    approvedBy: text("approved_by"),
    approvedAt: text("approved_at"),
    rejectionReason: text("rejection_reason"),
    remarks: text("remarks"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [
    index("duty_entries_sp_date_idx").on(table.spNumber, table.dutyDate),
    index("duty_entries_status_idx").on(table.approvalStatus),
  ]
);

// 6. ApprovedAttendance (Official Attendance Ledger — 1 row per employee per date)
export const approvedAttendance = pgTable(
  "approved_attendance",
  {
    id: serial("id").primaryKey(),
    dutyEntryId: integer("duty_entry_id"),
    spNumber: text("sp_number").notNull(),
    employeeId: integer("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "restrict" }),
    employeeName: text("employee_name").notNull(),
    dutyDate: text("duty_date").notNull(), // YYYY-MM-DD
    year: integer("year").notNull(),
    month: integer("month").notNull(), // 1-12
    dayOfWeek: text("day_of_week").notNull(),
    shiftCode: text("shift_code").notNull(), // A | B | C | G | OFF | LEAVE
    scheduledTiming: text("scheduled_timing").notNull(),
    dutyInTime: text("duty_in_time").notNull(), // Effective attendance start time
    dutyOutTime: text("duty_out_time").notNull(),
    actualPunchInAt: timestamp("actual_punch_in_at", { withTimezone: true }),
    attendanceStartAt: timestamp("attendance_start_at", { withTimezone: true }),
    actualPunchOutAt: timestamp("actual_punch_out_at", { withTimezone: true }),
    isOvernightShift: boolean("is_overnight_shift").notNull().default(false),
    isAutoPunchOut: boolean("is_auto_punch_out").notNull().default(false),
    attendanceStatus: text("attendance_status").notNull(), // Present | OFF | Leave
    approvedBy: text("approved_by").notNull(),
    approvedAt: text("approved_at").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("approved_attendance_sp_date_uniq").on(
      table.spNumber,
      table.dutyDate
    ),
    index("approved_attendance_year_month_idx").on(table.year, table.month),
  ]
);

// 7. ShiftAssignments (Scheduled Roster & History)
export const shiftAssignments = pgTable(
  "shift_assignments",
  {
    id: serial("id").primaryKey(),
    spNumber: text("sp_number").notNull(),
    employeeId: integer("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "restrict" }),
    dutyDate: text("duty_date").notNull(), // YYYY-MM-DD
    shiftCode: text("shift_code").notNull(), // A | B | C | G | OFF | LEAVE
    shiftTiming: text("shift_timing").notNull(),
    assignedBy: text("assigned_by").notNull(),
    notes: text("notes"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [
    index("shift_assignments_sp_date_idx").on(table.spNumber, table.dutyDate),
  ]
);

// 8. LeaveRecords
export const leaveRecords = pgTable(
  "leave_records",
  {
    id: serial("id").primaryKey(),
    spNumber: text("sp_number").notNull(),
    employeeId: integer("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "restrict" }),
    leaveDate: text("leave_date").notNull(), // YYYY-MM-DD
    leaveType: text("leave_type").notNull().default("Authorized Leave"),
    reason: text("reason"),
    approvedBy: text("approved_by").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("leave_records_sp_date_uniq").on(
      table.spNumber,
      table.leaveDate
    ),
  ]
);

// 9. OffDayRecords
export const offDayRecords = pgTable(
  "off_day_records",
  {
    id: serial("id").primaryKey(),
    spNumber: text("sp_number").notNull(),
    employeeId: integer("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "restrict" }),
    offDate: text("off_date").notNull(), // YYYY-MM-DD
    reason: text("reason").notNull().default("Scheduled Weekly OFF"),
    assignedBy: text("assigned_by").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("off_day_records_sp_date_uniq").on(
      table.spNumber,
      table.offDate
    ),
  ]
);

// 10. AdminUsers (Protected Admin Credentials + Verified Employee Link)
export const adminUsers = pgTable(
  "admin_users",
  {
    id: serial("id").primaryKey(),
    username: text("username").notNull().unique(),
    fullName: text("full_name").notNull(),
    email: text("email"),
    role: text("role").notNull().default("CHIEF_DUTY_CONTROLLER"),
    passwordHash: text("password_hash").notNull(),
    employeeId: integer("employee_id").references(() => employees.id, {
      onDelete: "set null",
    }),
    spNumber: text("sp_number"),
    isActive: boolean("is_active").notNull().default(true),
    lastLoginAt: text("last_login_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("admin_users_username_idx").on(table.username),
    index("admin_users_active_idx").on(table.isActive),
  ]
);

// 11. ApprovalHistory (Immutable Approval & Rejection Ledger)
export const approvalHistory = pgTable(
  "approval_history",
  {
    id: serial("id").primaryKey(),
    dutyEntryId: integer("duty_entry_id"),
    spNumber: text("sp_number").notNull(),
    employeeName: text("employee_name").notNull(),
    dutyDate: text("duty_date").notNull(),
    action: text("action").notNull(), // APPROVED | REJECTED | CORRECTED | REGISTRATION_APPROVED | REGISTRATION_REJECTED
    adminUsername: text("admin_username").notNull(),
    actionTimestamp: text("action_timestamp").notNull(),
    details: text("details").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [index("approval_history_sp_idx").on(table.spNumber)]
);

// 12. AuditLogs (Comprehensive Immutable Audit Trail)
export const auditLogs = pgTable(
  "audit_logs",
  {
    id: serial("id").primaryKey(),
    actorRole: text("actor_role").notNull(), // ADMIN | EMPLOYEE | SYSTEM
    actorIdentifier: text("actor_identifier").notNull(),
    actionType: text("action_type").notNull(),
    targetEntity: text("target_entity").notNull(),
    targetIdentifier: text("target_identifier").notNull(),
    beforeSnapshot: text("before_snapshot"),
    afterSnapshot: text("after_snapshot"),
    ipOrDevice: text("ip_or_device").default("Web / Android Client"),
    timestampIst: text("timestamp_ist").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    index("audit_logs_actor_idx").on(table.actorIdentifier),
    index("audit_logs_action_idx").on(table.actionType),
  ]
);

// 13. SalaryConfigs (Versioned Salary Rates & Allowances with Effective Dates)
export const salaryConfigs = pgTable(
  "salary_configs",
  {
    id: serial("id").primaryKey(),
    effectiveFrom: text("effective_from").notNull(), // YYYY-MM-DD
    isActive: boolean("is_active").notNull().default(true),
    skilledDutyRate: numeric("skilled_duty_rate", { precision: 10, scale: 2 })
      .notNull()
      .default("491.00"),
    semiskilledDutyRate: numeric("semiskilled_duty_rate", {
      precision: 10,
      scale: 2,
    })
      .notNull()
      .default("447.00"),
    unskilledDutyRate: numeric("unskilled_duty_rate", {
      precision: 10,
      scale: 2,
    })
      .notNull()
      .default("406.00"),
    skilledAttendBonus: numeric("skilled_attend_bonus", {
      precision: 10,
      scale: 2,
    })
      .notNull()
      .default("54.00"),
    semiskilledAttendBonus: numeric("semiskilled_attend_bonus", {
      precision: 10,
      scale: 2,
    })
      .notNull()
      .default("52.00"),
    unskilledAttendBonus: numeric("unskilled_attend_bonus", {
      precision: 10,
      scale: 2,
    })
      .notNull()
      .default("50.00"),
    skilledFoodAllow: numeric("skilled_food_allow", { precision: 10, scale: 2 })
      .notNull()
      .default("40.00"),
    semiskilledFoodAllow: numeric("semiskilled_food_allow", {
      precision: 10,
      scale: 2,
    })
      .notNull()
      .default("40.00"),
    unskilledFoodAllow: numeric("unskilled_food_allow", {
      precision: 10,
      scale: 2,
    })
      .notNull()
      .default("40.00"),
    skilledOtherAllow: numeric("skilled_other_allow", {
      precision: 10,
      scale: 2,
    })
      .notNull()
      .default("111.00"),
    semiskilledOtherAllow: numeric("semiskilled_other_allow", {
      precision: 10,
      scale: 2,
    })
      .notNull()
      .default("105.00"),
    unskilledOtherAllow: numeric("unskilled_other_allow", {
      precision: 10,
      scale: 2,
    })
      .notNull()
      .default("98.00"),
    pfPercent: numeric("pf_percent", { precision: 6, scale: 3 })
      .notNull()
      .default("12.000"),
    esicPercent: numeric("esic_percent", { precision: 6, scale: 3 })
      .notNull()
      .default("0.750"),
    defaultOtHours: numeric("default_ot_hours", { precision: 8, scale: 2 })
      .notNull()
      .default("0.00"),
    ptaxFormula: text("ptax_formula")
      .notNull()
      .default(
        "IF(AND(T>=10000,T<20000),0,IF(AND(T>=20001,T<30000),100,IF(AND(T>=30001,T<50000),140,0)))"
      ),
    notes: text("notes"),
    updatedBy: text("updated_by").notNull(),
    updatedAtIst: text("updated_at_ist").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    index("salary_configs_active_idx").on(table.isActive),
    index("salary_configs_effective_from_idx").on(table.effectiveFrom),
  ]
);

// 14. MonthlySalaryAdjustments (Admin employee-wise OT, Advance, Leave, Holiday, Extra)
export const monthlySalaryAdjustments = pgTable(
  "monthly_salary_adjustments",
  {
    id: serial("id").primaryKey(),
    spNumber: text("sp_number").notNull(),
    employeeId: integer("employee_id").references(() => employees.id, {
      onDelete: "restrict",
    }),
    salaryYear: integer("salary_year").notNull(),
    salaryMonth: integer("salary_month").notNull(), // 1-12
    otHours: numeric("ot_hours", { precision: 8, scale: 2 })
      .notNull()
      .default("0.00"),
    advanceAmount: numeric("advance_amount", { precision: 12, scale: 2 })
      .notNull()
      .default("0.00"),
    leaveAmount: numeric("leave_amount", { precision: 12, scale: 2 })
      .notNull()
      .default("0.00"),
    holidayAmount: numeric("holiday_amount", { precision: 12, scale: 2 })
      .notNull()
      .default("0.00"),
    extraAmount: numeric("extra_amount", { precision: 12, scale: 2 })
      .notNull()
      .default("0.00"),
    notes: text("notes"),
    updatedBy: text("updated_by").notNull(),
    updatedAtIst: text("updated_at_ist").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("monthly_salary_adj_sp_ym_uniq").on(
      table.spNumber,
      table.salaryYear,
      table.salaryMonth
    ),
    index("monthly_salary_adj_ym_idx").on(table.salaryYear, table.salaryMonth),
  ]
);

// 15. SalaryUploadBatches (Multi-sheet Excel Upload Audit & Totals)
export const salaryUploadBatches = pgTable(
  "salary_upload_batches",
  {
    id: serial("id").primaryKey(),
    salaryYear: integer("salary_year").notNull(),
    salaryMonth: integer("salary_month").notNull(), // 1-12
    fileName: text("file_name").notNull(),
    worksheetsJson: text("worksheets_json").notNull(),
    khan1Count: integer("khan1_count").notNull().default(0),
    khan2Count: integer("khan2_count").notNull().default(0),
    totalRecords: integer("total_records").notNull().default(0),
    totalGross: numeric("total_gross", { precision: 14, scale: 2 })
      .notNull()
      .default("0.00"),
    totalDeduction: numeric("total_deduction", { precision: 14, scale: 2 })
      .notNull()
      .default("0.00"),
    totalNet: numeric("total_net", { precision: 14, scale: 2 })
      .notNull()
      .default("0.00"),
    status: text("status").notNull().default("IMPORTED"), // IMPORTED | SUPERSEDED
    uploadedBy: text("uploaded_by").notNull(),
    uploadedAtIst: text("uploaded_at_ist").notNull(),
    notes: text("notes"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    index("salary_upload_batches_ym_idx").on(
      table.salaryYear,
      table.salaryMonth
    ),
  ]
);

// 16. MonthlySalaryRecords (Immutable Historical Monthly Payroll from KHAN1/KHAN2 Excel)
export const monthlySalaryRecords = pgTable(
  "monthly_salary_records",
  {
    id: serial("id").primaryKey(),
    batchId: integer("batch_id")
      .notNull()
      .references(() => salaryUploadBatches.id, { onDelete: "restrict" }),
    spNumber: text("sp_number").notNull(),
    employeeId: integer("employee_id").references(() => employees.id, {
      onDelete: "set null",
    }),
    salaryYear: integer("salary_year").notNull(),
    salaryMonth: integer("salary_month").notNull(), // 1-12
    sheetName: text("sheet_name").notNull(), // KHAN1 | KHAN2
    excelRowNumber: integer("excel_row_number").notNull(),
    serialNo: integer("serial_no"),
    employeeName: text("employee_name").notNull(),
    allowanceFlag: text("allowance_flag").notNull().default("YES"),
    uanNumber: text("uan_number"),
    esicNumber: text("esic_number"),
    skillMatrix: text("skill_matrix").notNull(),
    dutyAttend: numeric("duty_attend", { precision: 10, scale: 2 })
      .notNull()
      .default("0.00"),
    otHours: numeric("ot_hours", { precision: 10, scale: 2 })
      .notNull()
      .default("0.00"),
    dailyRate: numeric("daily_rate", { precision: 10, scale: 2 })
      .notNull()
      .default("0.00"),
    otRate: numeric("ot_rate", { precision: 10, scale: 2 })
      .notNull()
      .default("0.00"),
    basicPayment: numeric("basic_payment", { precision: 12, scale: 2 })
      .notNull()
      .default("0.00"),
    otPayment: numeric("ot_payment", { precision: 12, scale: 2 })
      .notNull()
      .default("0.00"),
    attendBonus: numeric("attend_bonus", { precision: 12, scale: 2 })
      .notNull()
      .default("0.00"),
    foodAllow: numeric("food_allow", { precision: 12, scale: 2 })
      .notNull()
      .default("0.00"),
    otherAllow: numeric("other_allow", { precision: 12, scale: 2 })
      .notNull()
      .default("0.00"),
    leaveAmount: numeric("leave_amount", { precision: 12, scale: 2 })
      .notNull()
      .default("0.00"),
    holidayAmount: numeric("holiday_amount", { precision: 12, scale: 2 })
      .notNull()
      .default("0.00"),
    extraAmount: numeric("extra_amount", { precision: 12, scale: 2 })
      .notNull()
      .default("0.00"),
    grossPayment: numeric("gross_payment", { precision: 12, scale: 2 })
      .notNull()
      .default("0.00"),
    pfAmount: numeric("pf_amount", { precision: 12, scale: 2 })
      .notNull()
      .default("0.00"),
    esicAmount: numeric("esic_amount", { precision: 12, scale: 2 })
      .notNull()
      .default("0.00"),
    ptaxAmount: numeric("ptax_amount", { precision: 12, scale: 2 })
      .notNull()
      .default("0.00"),
    advanceAmount: numeric("advance_amount", { precision: 12, scale: 2 })
      .notNull()
      .default("0.00"),
    totalDeduction: numeric("total_deduction", { precision: 12, scale: 2 })
      .notNull()
      .default("0.00"),
    netPayable: numeric("net_payable", { precision: 12, scale: 2 })
      .notNull()
      .default("0.00"),
    attendBonusHeader: text("attend_bonus_header"),
    foodAllowHeader: text("food_allow_header"),
    otherAllowHeader: text("other_allow_header"),
    isLocked: boolean("is_locked").notNull().default(true),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("monthly_salary_rec_sp_ym_uniq").on(
      table.spNumber,
      table.salaryYear,
      table.salaryMonth
    ),
    index("monthly_salary_rec_ym_idx").on(table.salaryYear, table.salaryMonth),
    index("monthly_salary_rec_batch_idx").on(table.batchId),
  ]
);

// 17. ScheduleExecutions (Idempotent audit ledger for Vercel Schedules runs)
export const scheduleExecutions = pgTable(
  "schedule_executions",
  {
    id: serial("id").primaryKey(),
    executionId: text("execution_id").notNull().unique(),
    scheduleName: text("schedule_name").notNull(),
    scheduledAt: text("scheduled_at").notNull(),
    processedCount: integer("processed_count").notNull().default(0),
    executedAtIst: text("executed_at_ist").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("schedule_executions_exec_id_idx").on(table.executionId),
  ]
);

// 18. AdminPasswordResetTokens (Hashed, single-use, time-limited Admin reset tokens)
export const adminPasswordResetTokens = pgTable(
  "admin_password_reset_tokens",
  {
    id: serial("id").primaryKey(),
    adminUserId: integer("admin_user_id")
      .notNull()
      .references(() => adminUsers.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    requestedIp: text("requested_ip"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("admin_reset_tokens_hash_uniq").on(table.tokenHash),
    index("admin_reset_tokens_admin_idx").on(
      table.adminUserId,
      table.expiresAt
    ),
  ]
);

// 19. ApiRateLimits (Distributed PostgreSQL Per-IP Rate Limiter — Hashed Keys Only, RLS Locked)
export const apiRateLimits = pgTable(
  "api_rate_limits",
  {
    bucketKey: text("bucket_key").primaryKey(),
    routeScope: text("route_scope").notNull(),
    windowStart: timestamp("window_start", { withTimezone: true })
      .defaultNow()
      .notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    requestCount: integer("request_count").notNull().default(1),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("api_rate_limits_expires_at_idx").on(table.expiresAt),
    index("api_rate_limits_scope_expires_idx").on(
      table.routeScope,
      table.expiresAt
    ),
  ]
);

// 20. Advertisements (Admin-Managed Login Screen Sliding Carousel Campaigns)
export const advertisements = pgTable(
  "advertisements",
  {
    id: serial("id").primaryKey(),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    mediaType: text("media_type").notNull().default("IMAGE"), // IMAGE | VIDEO
    storageBucket: text("storage_bucket").notNull().default("advertisements"),
    storagePath: text("storage_path").notNull(),
    mimeType: text("mime_type").notNull(),
    fileSizeBytes: integer("file_size_bytes").notNull(),
    originalFilename: text("original_filename"),
    imageWidth: integer("image_width"),
    imageHeight: integer("image_height"),
    destinationUrl: text("destination_url"),
    displayDurationSeconds: integer("display_duration_seconds")
      .notNull()
      .default(2),
    campaignStartDate: text("campaign_start_date").notNull(), // YYYY-MM-DD (Asia/Kolkata)
    campaignDurationDays: integer("campaign_duration_days")
      .notNull()
      .default(7),
    expiryDate: text("expiry_date").notNull(), // YYYY-MM-DD (Asia/Kolkata, exclusive midnight boundary)
    expiryAt: timestamp("expiry_at", { withTimezone: true }).notNull(),
    displayOrder: integer("display_order").notNull().default(1),
    isActive: boolean("is_active").notNull().default(true),
    createdBy: text("created_by").notNull(),
    updatedBy: text("updated_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("advertisements_active_schedule_idx").on(
      table.isActive,
      table.campaignStartDate,
      table.expiryDate,
      table.displayOrder,
      table.id
    ),
    index("advertisements_order_idx").on(table.displayOrder, table.id),
  ]
);

// 21. AdvertisementSettings (Singleton Global Playback Mode: LOOP | NO_LOOP)
export const advertisementSettings = pgTable("advertisement_settings", {
  id: integer("id").primaryKey(),
  playbackMode: text("playback_mode").notNull().default("NO_LOOP"), // LOOP | NO_LOOP
  updatedBy: text("updated_by").notNull().default("SYSTEM"),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
});

// 22. AppUpdateSettings (Singleton Admin-Managed Android APK Update Policy)
export const appUpdateSettings = pgTable("app_update_settings", {
  id: integer("id").primaryKey(),
  updateAvailable: boolean("update_available").notNull().default(true),
  updateMode: text("update_mode").notNull().default("OPTIONAL"), // OPTIONAL | MANDATORY
  minimumSupportedVersionCode: integer("minimum_supported_version_code")
    .notNull()
    .default(12),
  latestVersionOverride: text("latest_version_override"),
  versionCodeOverride: integer("version_code_override"),
  downloadUrlOverride: text("download_url_override"),
  sha256Override: text("sha256_override"),
  releaseNotesOverride: text("release_notes_override"),
  publishedAtOverride: text("published_at_override"),
  updatedBy: text("updated_by").notNull().default("SYSTEM"),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
});

// 23. AdminPushTokens (Registered Android FCM Device Tokens — Authorized Admins Only)
export const adminPushTokens = pgTable(
  "admin_push_tokens",
  {
    id: serial("id").primaryKey(),
    adminUserId: integer("admin_user_id")
      .notNull()
      .references(() => adminUsers.id, { onDelete: "cascade" }),
    adminUsername: text("admin_username").notNull(),
    deviceToken: text("device_token").notNull(),
    deviceId: text("device_id"),
    deviceLabel: text("device_label").notNull().default("Android Device"),
    platform: text("platform").notNull().default("android"),
    isActive: boolean("is_active").notNull().default(true),
    disabledByUser: boolean("disabled_by_user").notNull().default(false),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    lastError: text("last_error"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("admin_push_tokens_token_uniq").on(table.deviceToken),
    index("admin_push_tokens_admin_active_idx").on(
      table.adminUserId,
      table.isActive
    ),
    index("admin_push_tokens_dispatch_idx").on(
      table.isActive,
      table.disabledByUser
    ),
  ]
);

// 24. PushNotificationEvents (Idempotent Approval Notification Event Ledger)
export const pushNotificationEvents = pgTable(
  "push_notification_events",
  {
    id: serial("id").primaryKey(),
    eventKey: text("event_key").notNull(),
    eventType: text("event_type").notNull(),
    approvalRequestId: text("approval_request_id").notNull(),
    title: text("title").notNull(),
    body: text("body").notNull(),
    targetTab: text("target_tab").notNull().default("APPROVALS"),
    targetSubSection: text("target_sub_section").notNull().default("DUTY"),
    recipientCount: integer("recipient_count").notNull().default(0),
    successCount: integer("success_count").notNull().default(0),
    failureCount: integer("failure_count").notNull().default(0),
    status: text("status").notNull().default("PENDING"),
    errorMessage: text("error_message"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("push_notification_events_key_uniq").on(table.eventKey),
    index("push_notification_events_type_created_idx").on(
      table.eventType,
      table.createdAt
    ),
  ]
);

// 25. PushNotificationDeliveries (Per-Device Delivery Audit & Deduplication)
export const pushNotificationDeliveries = pgTable(
  "push_notification_deliveries",
  {
    id: serial("id").primaryKey(),
    eventId: integer("event_id")
      .notNull()
      .references(() => pushNotificationEvents.id, { onDelete: "cascade" }),
    recipientAdminId: integer("recipient_admin_id")
      .notNull()
      .references(() => adminUsers.id, { onDelete: "cascade" }),
    deviceTokenId: integer("device_token_id").references(
      () => adminPushTokens.id,
      { onDelete: "set null" }
    ),
    status: text("status").notNull(),
    fcmMessageId: text("fcm_message_id"),
    errorCode: text("error_code"),
    errorMessage: text("error_message"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
  },
  (table) => [
    index("push_notification_deliveries_event_idx").on(table.eventId),
  ]
);

// 26. EmployeeProfileDetailUploads (Excel Upload Metadata for Imported Profile Details)
export const employeeProfileDetailUploads = pgTable(
  "employee_profile_detail_uploads",
  {
    id: serial("id").primaryKey(),
    fileName: text("file_name").notNull(),
    sheetName: text("sheet_name").notNull().default("Sheet1"),
    recordCount: integer("record_count").notNull().default(0),
    uploadedBy: text("uploaded_by").notNull(),
    uploadedAtIst: text("uploaded_at_ist").notNull(),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("employee_profile_detail_uploads_active_idx").on(
      table.isActive,
      table.id
    ),
  ]
);

// 27. EmployeeProfileDetails (Active Imported DOB, DOJ, JNTVTI Dataset — Never Modifies Master Employees)
export const employeeProfileDetails = pgTable(
  "employee_profile_details",
  {
    id: serial("id").primaryKey(),
    uploadId: integer("upload_id").references(
      () => employeeProfileDetailUploads.id,
      { onDelete: "set null" }
    ),
    employeeId: integer("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    spNumber: text("sp_number").notNull(),
    excelEmployeeName: text("excel_employee_name"),
    dobDate: text("dob_date").notNull(), // YYYY-MM-DD (rendered as DD-MM-YYYY)
    dojDate: text("doj_date").notNull(), // YYYY-MM-DD (rendered as DD-MM-YYYY)
    jntvtiResult: text("jntvti_result"), // PASS | FAIL | NOT DONE | NULL
    updatedBy: text("updated_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("employee_profile_details_sp_uniq").on(table.spNumber),
    uniqueIndex("employee_profile_details_emp_uniq").on(table.employeeId),
  ]
);

// 28. SafetyPassSettings (Singleton Configurable Expiry Threshold — Default 30 Days)
export const safetyPassSettings = pgTable("safety_pass_settings", {
  id: integer("id").primaryKey(),
  expiringSoonDays: integer("expiring_soon_days").notNull().default(30),
  criticalDays: integer("critical_days").notNull().default(7),
  updatedBy: text("updated_by").notNull().default("SYSTEM"),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
});

// 29. SafetyPassExpiryAlerts (Persistent Admin Expiry Alerts — Deduped per SP + Expiry Date)
export const safetyPassExpiryAlerts = pgTable(
  "safety_pass_expiry_alerts",
  {
    id: serial("id").primaryKey(),
    employeeId: integer("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    spNumber: text("sp_number").notNull(),
    employeeName: text("employee_name").notNull(),
    expiryDate: text("expiry_date").notNull(), // YYYY-MM-DD (Asia/Kolkata)
    alertKey: text("alert_key").notNull(),
    status: text("status").notNull().default("ACTIVE"), // ACTIVE | RESOLVED
    pushEventId: integer("push_event_id"),
    pushStatus: text("push_status").notNull().default("PENDING"),
    pushError: text("push_error"),
    notifiedAt: timestamp("notified_at", { withTimezone: true }),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    resolvedBy: text("resolved_by"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("safety_pass_expiry_alerts_key_uniq").on(table.alertKey),
    index("safety_pass_expiry_alerts_status_idx").on(
      table.status,
      table.expiryDate
    ),
    index("safety_pass_expiry_alerts_sp_idx").on(table.spNumber, table.status),
  ]
);
