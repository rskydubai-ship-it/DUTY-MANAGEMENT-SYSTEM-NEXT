import {
  pgTable,
  serial,
  text,
  integer,
  boolean,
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
    department: text("department").notNull().default("Operations Division"),
    designation: text("designation").notNull(),
    phoneNumber: text("phone_number"),
    defaultShift: text("default_shift").notNull().default("A"), // A | B | C | G | OFF | LEAVE
    profilePhotoUrl: text("profile_photo_url"),
    isMasterActive: boolean("is_master_active").notNull().default(true),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("employees_sp_number_idx").on(table.spNumber),
    index("employees_active_idx").on(table.isMasterActive),
    index("employees_designation_idx").on(table.designation),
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

// 3. FaceProfiles (Biometric Reference Photo & Normalized Feature Vector)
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
    dutyInTime: text("duty_in_time"),
    dutyInTimestamp: text("duty_in_timestamp"),
    dutyInMethod: text("duty_in_method"), // FACE_RECOGNITION | SP_NUMBER_PUNCH | ADMIN_ENTRY
    dutyInFaceScore: text("duty_in_face_score"),
    dutyOutTime: text("duty_out_time"),
    dutyOutTimestamp: text("duty_out_timestamp"),
    dutyOutMethod: text("duty_out_method"), // FACE_RECOGNITION | SP_NUMBER_PUNCH | ADMIN_ENTRY
    dutyOutFaceScore: text("duty_out_face_score"),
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
    dutyInTime: text("duty_in_time").notNull(),
    dutyOutTime: text("duty_out_time").notNull(),
    isOvernightShift: boolean("is_overnight_shift").notNull().default(false),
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
    role: text("role").notNull().default("CHIEF_DUTY_CONTROLLER"),
    passwordHash: text("password_hash").notNull(),
    employeeId: integer("employee_id").references(() => employees.id, {
      onDelete: "set null",
    }),
    spNumber: text("sp_number"),
    lastLoginAt: text("last_login_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [uniqueIndex("admin_users_username_idx").on(table.username)]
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
