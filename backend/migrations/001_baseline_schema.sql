-- Up Migration
-- ============================================================================
-- BASELINE SCHEMA MIGRATION: 001_baseline_schema.sql
-- Represents the authoritative 25-table database schema for Hospital Management.
-- Assembled from:
--   1. backend/hospital_management_schema.sql (23 tables)
--   2. backend/addMultiUserAudit.sql (audit_logs + users.is_active)
--   3. backend/addEmployeeDailyDuties.sql (employee_daily_duties)
-- ============================================================================

--
-- PostgreSQL database dump
--



-- Dumped from database version 18.4
-- Dumped by pg_dump version 18.4

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: attendance; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.attendance (
    id integer NOT NULL,
    employee_id integer,
    attendance_date date NOT NULL,
    check_in timestamp without time zone,
    check_out timestamp without time zone,
    total_hours numeric(5,2),
    overtime_hours numeric(5,2) DEFAULT 0,
    status character varying(20) DEFAULT 'PRESENT'::character varying,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    remarks text,
    fine_minutes integer DEFAULT 0
);


--
-- Name: attendance_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.attendance_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: attendance_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.attendance_id_seq OWNED BY public.attendance.id;


--
-- Name: attendance_machine_punches; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.attendance_machine_punches (
    id integer NOT NULL,
    device_id integer NOT NULL,
    source_table character varying(100) NOT NULL,
    device_log_id bigint NOT NULL,
    machine_user_id character varying(100) NOT NULL,
    punch_time timestamp without time zone NOT NULL,
    work_code integer,
    employee_id integer,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    source_record_key character varying(300),
    CONSTRAINT chk_attendance_machine_punch_device_id CHECK ((device_id > 0)),
    CONSTRAINT chk_attendance_machine_punch_device_log_id CHECK ((device_log_id >= 0))
);


--
-- Name: attendance_machine_punches_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.attendance_machine_punches_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: attendance_machine_punches_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.attendance_machine_punches_id_seq OWNED BY public.attendance_machine_punches.id;


--
-- Name: attendance_machine_sqlserver_cursors; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.attendance_machine_sqlserver_cursors (
    id integer NOT NULL,
    device_serial character varying(100) NOT NULL,
    source_table character varying(200) NOT NULL,
    last_log_date_time timestamp without time zone CONSTRAINT attendance_machine_sqlserver_cursor_last_log_date_time_not_null NOT NULL,
    last_employee_code character varying(100) CONSTRAINT attendance_machine_sqlserver_cursor_last_employee_code_not_null NOT NULL,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: attendance_machine_sqlserver_cursors_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.attendance_machine_sqlserver_cursors ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.attendance_machine_sqlserver_cursors_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: attendance_machine_sqlserver_punches; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.attendance_machine_sqlserver_punches (
    id integer NOT NULL,
    device_serial character varying(100) NOT NULL,
    source_table character varying(200) NOT NULL,
    employee_code character varying(100) NOT NULL,
    punch_time timestamp without time zone NOT NULL,
    direction character varying(50),
    source_record_key character varying(300) NOT NULL,
    employee_id integer,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: attendance_machine_sqlserver_punches_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.attendance_machine_sqlserver_punches ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.attendance_machine_sqlserver_punches_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: attendance_machine_sync_cursors; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.attendance_machine_sync_cursors (
    id integer NOT NULL,
    device_id integer NOT NULL,
    source_table character varying(100) NOT NULL,
    device_log_id bigint NOT NULL,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT chk_attendance_machine_sync_cursor_device_id CHECK ((device_id > 0)),
    CONSTRAINT chk_attendance_machine_sync_cursor_device_log_id CHECK ((device_log_id >= 0))
);


--
-- Name: attendance_machine_sync_cursors_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.attendance_machine_sync_cursors_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: attendance_machine_sync_cursors_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.attendance_machine_sync_cursors_id_seq OWNED BY public.attendance_machine_sync_cursors.id;


--
-- Name: departments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.departments (
    id integer NOT NULL,
    name character varying(100) NOT NULL,
    description text,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: departments_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.departments_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: departments_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.departments_id_seq OWNED BY public.departments.id;


--
-- Name: employee_addresses; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.employee_addresses (
    id integer NOT NULL,
    employee_id integer NOT NULL,
    address_type character varying(20) NOT NULL,
    address_line1 text,
    address_line2 text,
    city character varying(100),
    state character varying(100),
    pincode character varying(20),
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: employee_addresses_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.employee_addresses_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: employee_addresses_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.employee_addresses_id_seq OWNED BY public.employee_addresses.id;


--
-- Name: employee_attendance_machine_mappings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.employee_attendance_machine_mappings (
    id integer NOT NULL,
    employee_id integer NOT NULL,
    machine_user_id character varying(100) NOT NULL,
    device_serial character varying(100) NOT NULL,
    effective_from date NOT NULL,
    effective_to date,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT employee_machine_mapping_date_check CHECK (((effective_to IS NULL) OR (effective_to >= effective_from)))
);


--
-- Name: employee_attendance_machine_mappings_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.employee_attendance_machine_mappings_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: employee_attendance_machine_mappings_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.employee_attendance_machine_mappings_id_seq OWNED BY public.employee_attendance_machine_mappings.id;


--
-- Name: employee_bank_details; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.employee_bank_details (
    id integer NOT NULL,
    employee_id integer NOT NULL,
    bank_name character varying(100),
    ifsc_code character varying(20),
    account_number character varying(50),
    account_holder_name character varying(150),
    upi_id character varying(100),
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: employee_bank_details_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.employee_bank_details_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: employee_bank_details_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.employee_bank_details_id_seq OWNED BY public.employee_bank_details.id;


--
-- Name: employee_employment_details; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.employee_employment_details (
    id integer NOT NULL,
    employee_id integer NOT NULL,
    uan_number character varying(50),
    pan_number character varying(20),
    aadhaar_number character varying(20),
    pf_number character varying(50),
    pf_joining_date date,
    esi_number character varying(50),
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: employee_employment_details_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.employee_employment_details_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: employee_employment_details_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.employee_employment_details_id_seq OWNED BY public.employee_employment_details.id;


--
-- Name: employee_personal_details; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.employee_personal_details (
    id integer NOT NULL,
    employee_id integer NOT NULL,
    gender character varying(20),
    date_of_birth date,
    blood_group character varying(10),
    marital_status character varying(20),
    father_name character varying(150),
    mother_name character varying(150),
    spouse_name character varying(150),
    emergency_contact character varying(20),
    physically_challenged boolean DEFAULT false,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: employee_personal_details_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.employee_personal_details_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: employee_personal_details_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.employee_personal_details_id_seq OWNED BY public.employee_personal_details.id;


--
-- Name: employee_shift_assignments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.employee_shift_assignments (
    id integer NOT NULL,
    employee_id integer NOT NULL,
    shift_id integer NOT NULL,
    effective_from date NOT NULL,
    effective_to date,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: employee_shift_assignments_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.employee_shift_assignments_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: employee_shift_assignments_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.employee_shift_assignments_id_seq OWNED BY public.employee_shift_assignments.id;


--
-- Name: employee_shifts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.employee_shifts (
    id integer NOT NULL,
    employee_id integer,
    shift_id integer,
    effective_from date NOT NULL,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: employee_shifts_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.employee_shifts_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: employee_shifts_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.employee_shifts_id_seq OWNED BY public.employee_shifts.id;


--
-- Name: employee_weekly_offs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.employee_weekly_offs (
    id integer NOT NULL,
    employee_id integer NOT NULL,
    day_of_week character varying(20) NOT NULL,
    is_active boolean DEFAULT true,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: employee_weekly_offs_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.employee_weekly_offs_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: employee_weekly_offs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.employee_weekly_offs_id_seq OWNED BY public.employee_weekly_offs.id;


--
-- Name: employees; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.employees (
    id integer NOT NULL,
    employee_code character varying(50) NOT NULL,
    full_name character varying(150) NOT NULL,
    email character varying(150),
    phone character varying(20),
    department_id integer,
    designation character varying(100),
    joining_date date,
    status character varying(20) DEFAULT 'ACTIVE'::character varying,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    weekly_off_id integer,
    shift_id integer,
    joining_letter_url text,
    leaving_date date,
    uan_number character varying(50),
    pan_number character varying(50),
    bank_account character varying(50),
    ifsc_code character varying(20)
);


--
-- Name: employees_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.employees_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: employees_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.employees_id_seq OWNED BY public.employees.id;


--
-- Name: leave_requests; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.leave_requests (
    id integer NOT NULL,
    employee_id integer,
    leave_type_id integer,
    start_date date NOT NULL,
    end_date date NOT NULL,
    reason text,
    status character varying(20) DEFAULT 'PENDING'::character varying,
    approved_by integer,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: leave_requests_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.leave_requests_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: leave_requests_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.leave_requests_id_seq OWNED BY public.leave_requests.id;


--
-- Name: organization_settings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.organization_settings (
    id integer NOT NULL,
    organization_name character varying(255),
    logo_url text,
    address text,
    city character varying(100),
    state character varying(100),
    pincode character varying(20),
    phone character varying(20),
    email character varying(255),
    website character varying(255),
    gst_number character varying(50),
    pan_number character varying(50),
    authorized_signatory character varying(255),
    authorized_designation character varying(255),
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    signature_url text
);


--
-- Name: organization_settings_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.organization_settings_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: organization_settings_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.organization_settings_id_seq OWNED BY public.organization_settings.id;


--
-- Name: payroll; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.payroll (
    id integer NOT NULL,
    employee_id integer,
    payroll_month integer NOT NULL,
    payroll_year integer NOT NULL,
    basic_salary numeric(12,2),
    overtime_amount numeric(12,2),
    allowance_amount numeric(12,2),
    deduction_amount numeric(12,2),
    net_salary numeric(12,2),
    status character varying(20) DEFAULT 'GENERATED'::character varying,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    gross_salary numeric(12,2) DEFAULT 0,
    payable_days numeric(10,2) DEFAULT 0,
    overtime_hours numeric(10,2) DEFAULT 0,
    basic numeric(12,2) DEFAULT 0,
    hra numeric(12,2) DEFAULT 0,
    other_allowance numeric(12,2) DEFAULT 0,
    system_overtime numeric(12,2) DEFAULT 0,
    electricity_bill numeric(12,2) DEFAULT 0,
    lic numeric(12,2) DEFAULT 0,
    pf numeric(12,2) DEFAULT 0,
    advance_amount numeric(12,2) DEFAULT 0,
    pt numeric(12,2) DEFAULT 0,
    system_fine numeric(12,2) DEFAULT 0,
    total_earnings numeric(12,2) DEFAULT 0,
    total_deductions numeric(12,2) DEFAULT 0,
    net_pay_amount numeric(12,2) DEFAULT 0,
    minus_hra numeric(12,2) DEFAULT 0,
    plus_ot_difference numeric(12,2) DEFAULT 0,
    remarks text,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    present_days integer DEFAULT 0,
    half_days integer DEFAULT 0,
    paid_leaves integer DEFAULT 0,
    fine_minutes numeric(12,2) DEFAULT 0,
    bonus numeric(12,2) DEFAULT 0,
    special_allowance numeric(12,2) DEFAULT 0,
    earned_basic numeric(12,2) DEFAULT 0,
    earned_hra numeric(12,2) DEFAULT 0,
    earned_allowance numeric(12,2) DEFAULT 0,
    salary_structure_deduction numeric(12,2) DEFAULT 0
);


--
-- Name: payroll_adjustments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.payroll_adjustments (
    id integer NOT NULL,
    employee_id integer NOT NULL,
    payroll_month integer NOT NULL,
    payroll_year integer NOT NULL,
    electricity_bill numeric(12,2) DEFAULT 0,
    advance_amount numeric(12,2) DEFAULT 0,
    bonus numeric(12,2) DEFAULT 0,
    special_allowance numeric(12,2) DEFAULT 0,
    remarks text,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: payroll_adjustments_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.payroll_adjustments_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: payroll_adjustments_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.payroll_adjustments_id_seq OWNED BY public.payroll_adjustments.id;


--
-- Name: payroll_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.payroll_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: payroll_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.payroll_id_seq OWNED BY public.payroll.id;


--
-- Name: salary_slips; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.salary_slips (
    id integer NOT NULL,
    payroll_id integer,
    generated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    file_path character varying(500),
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: salary_slips_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.salary_slips_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: salary_slips_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.salary_slips_id_seq OWNED BY public.salary_slips.id;


--
-- Name: salary_structures; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.salary_structures (
    id integer NOT NULL,
    employee_id integer,
    basic_salary numeric(12,2) NOT NULL,
    overtime_rate numeric(12,2) DEFAULT 100,
    allowance numeric(12,2) DEFAULT 0,
    deduction numeric(12,2) DEFAULT 0,
    effective_from date NOT NULL,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    hra numeric(12,2) DEFAULT 0,
    other_allowance numeric(12,2) DEFAULT 0,
    pf numeric(12,2) DEFAULT 0,
    pt numeric(12,2) DEFAULT 0,
    lic numeric(12,2) DEFAULT 0
);


--
-- Name: salary_structures_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.salary_structures_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: salary_structures_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.salary_structures_id_seq OWNED BY public.salary_structures.id;


--
-- Name: shifts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.shifts (
    id integer NOT NULL,
    shift_name character varying(100) NOT NULL,
    start_time time without time zone NOT NULL,
    end_time time without time zone NOT NULL,
    grace_minutes integer DEFAULT 0,
    overtime_allowed boolean DEFAULT true,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    required_hours numeric(5,2)
);


--
-- Name: shifts_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.shifts_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: shifts_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.shifts_id_seq OWNED BY public.shifts.id;


--
-- Name: users; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.users (
    id integer NOT NULL,
    employee_id integer,
    username character varying(100) NOT NULL,
    password_hash text NOT NULL,
    role character varying(20) NOT NULL,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT users_role_check CHECK (((role)::text = ANY ((ARRAY['ADMIN'::character varying, 'EMPLOYEE'::character varying])::text[])))
);


--
-- Name: users_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.users_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: users_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.users_id_seq OWNED BY public.users.id;


--
-- Name: attendance id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attendance ALTER COLUMN id SET DEFAULT nextval('public.attendance_id_seq'::regclass);


--
-- Name: attendance_machine_punches id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attendance_machine_punches ALTER COLUMN id SET DEFAULT nextval('public.attendance_machine_punches_id_seq'::regclass);


--
-- Name: attendance_machine_sync_cursors id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attendance_machine_sync_cursors ALTER COLUMN id SET DEFAULT nextval('public.attendance_machine_sync_cursors_id_seq'::regclass);


--
-- Name: departments id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.departments ALTER COLUMN id SET DEFAULT nextval('public.departments_id_seq'::regclass);


--
-- Name: employee_addresses id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.employee_addresses ALTER COLUMN id SET DEFAULT nextval('public.employee_addresses_id_seq'::regclass);


--
-- Name: employee_attendance_machine_mappings id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.employee_attendance_machine_mappings ALTER COLUMN id SET DEFAULT nextval('public.employee_attendance_machine_mappings_id_seq'::regclass);


--
-- Name: employee_bank_details id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.employee_bank_details ALTER COLUMN id SET DEFAULT nextval('public.employee_bank_details_id_seq'::regclass);


--
-- Name: employee_employment_details id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.employee_employment_details ALTER COLUMN id SET DEFAULT nextval('public.employee_employment_details_id_seq'::regclass);


--
-- Name: employee_personal_details id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.employee_personal_details ALTER COLUMN id SET DEFAULT nextval('public.employee_personal_details_id_seq'::regclass);


--
-- Name: employee_shift_assignments id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.employee_shift_assignments ALTER COLUMN id SET DEFAULT nextval('public.employee_shift_assignments_id_seq'::regclass);


--
-- Name: employee_shifts id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.employee_shifts ALTER COLUMN id SET DEFAULT nextval('public.employee_shifts_id_seq'::regclass);


--
-- Name: employee_weekly_offs id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.employee_weekly_offs ALTER COLUMN id SET DEFAULT nextval('public.employee_weekly_offs_id_seq'::regclass);


--
-- Name: employees id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.employees ALTER COLUMN id SET DEFAULT nextval('public.employees_id_seq'::regclass);


--
-- Name: leave_requests id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.leave_requests ALTER COLUMN id SET DEFAULT nextval('public.leave_requests_id_seq'::regclass);


--
-- Name: organization_settings id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.organization_settings ALTER COLUMN id SET DEFAULT nextval('public.organization_settings_id_seq'::regclass);


--
-- Name: payroll id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll ALTER COLUMN id SET DEFAULT nextval('public.payroll_id_seq'::regclass);


--
-- Name: payroll_adjustments id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_adjustments ALTER COLUMN id SET DEFAULT nextval('public.payroll_adjustments_id_seq'::regclass);


--
-- Name: salary_slips id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.salary_slips ALTER COLUMN id SET DEFAULT nextval('public.salary_slips_id_seq'::regclass);


--
-- Name: salary_structures id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.salary_structures ALTER COLUMN id SET DEFAULT nextval('public.salary_structures_id_seq'::regclass);


--
-- Name: shifts id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.shifts ALTER COLUMN id SET DEFAULT nextval('public.shifts_id_seq'::regclass);


--
-- Name: users id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users ALTER COLUMN id SET DEFAULT nextval('public.users_id_seq'::regclass);


--
-- Name: attendance_machine_punches attendance_machine_punches_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attendance_machine_punches
    ADD CONSTRAINT attendance_machine_punches_pkey PRIMARY KEY (id);


--
-- Name: attendance_machine_sqlserver_cursors attendance_machine_sqlserver_cursors_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attendance_machine_sqlserver_cursors
    ADD CONSTRAINT attendance_machine_sqlserver_cursors_pkey PRIMARY KEY (id);


--
-- Name: attendance_machine_sqlserver_punches attendance_machine_sqlserver_punches_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attendance_machine_sqlserver_punches
    ADD CONSTRAINT attendance_machine_sqlserver_punches_pkey PRIMARY KEY (id);


--
-- Name: attendance_machine_sync_cursors attendance_machine_sync_cursors_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attendance_machine_sync_cursors
    ADD CONSTRAINT attendance_machine_sync_cursors_pkey PRIMARY KEY (id);


--
-- Name: attendance attendance_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attendance
    ADD CONSTRAINT attendance_pkey PRIMARY KEY (id);


--
-- Name: departments departments_name_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.departments
    ADD CONSTRAINT departments_name_key UNIQUE (name);


--
-- Name: departments departments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.departments
    ADD CONSTRAINT departments_pkey PRIMARY KEY (id);


--
-- Name: employee_addresses employee_addresses_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.employee_addresses
    ADD CONSTRAINT employee_addresses_pkey PRIMARY KEY (id);


--
-- Name: employee_attendance_machine_mappings employee_attendance_machine_mappings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.employee_attendance_machine_mappings
    ADD CONSTRAINT employee_attendance_machine_mappings_pkey PRIMARY KEY (id);


--
-- Name: employee_bank_details employee_bank_details_employee_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.employee_bank_details
    ADD CONSTRAINT employee_bank_details_employee_id_key UNIQUE (employee_id);


--
-- Name: employee_bank_details employee_bank_details_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.employee_bank_details
    ADD CONSTRAINT employee_bank_details_pkey PRIMARY KEY (id);


--
-- Name: employee_employment_details employee_employment_details_employee_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.employee_employment_details
    ADD CONSTRAINT employee_employment_details_employee_id_key UNIQUE (employee_id);


--
-- Name: employee_employment_details employee_employment_details_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.employee_employment_details
    ADD CONSTRAINT employee_employment_details_pkey PRIMARY KEY (id);


--
-- Name: employee_attendance_machine_mappings employee_machine_mapping_unique_start; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.employee_attendance_machine_mappings
    ADD CONSTRAINT employee_machine_mapping_unique_start UNIQUE (device_serial, machine_user_id, effective_from);


--
-- Name: employee_personal_details employee_personal_details_employee_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.employee_personal_details
    ADD CONSTRAINT employee_personal_details_employee_id_key UNIQUE (employee_id);


--
-- Name: employee_personal_details employee_personal_details_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.employee_personal_details
    ADD CONSTRAINT employee_personal_details_pkey PRIMARY KEY (id);


--
-- Name: employee_shift_assignments employee_shift_assignments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.employee_shift_assignments
    ADD CONSTRAINT employee_shift_assignments_pkey PRIMARY KEY (id);


--
-- Name: employee_shifts employee_shifts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.employee_shifts
    ADD CONSTRAINT employee_shifts_pkey PRIMARY KEY (id);


--
-- Name: employee_weekly_offs employee_weekly_offs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.employee_weekly_offs
    ADD CONSTRAINT employee_weekly_offs_pkey PRIMARY KEY (id);


--
-- Name: employees employees_email_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.employees
    ADD CONSTRAINT employees_email_key UNIQUE (email);


--
-- Name: employees employees_employee_code_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.employees
    ADD CONSTRAINT employees_employee_code_key UNIQUE (employee_code);


--
-- Name: employees employees_phone_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.employees
    ADD CONSTRAINT employees_phone_key UNIQUE (phone);


--
-- Name: employees employees_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.employees
    ADD CONSTRAINT employees_pkey PRIMARY KEY (id);


--
-- Name: leave_requests leave_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.leave_requests
    ADD CONSTRAINT leave_requests_pkey PRIMARY KEY (id);


--
-- Name: organization_settings organization_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.organization_settings
    ADD CONSTRAINT organization_settings_pkey PRIMARY KEY (id);


--
-- Name: payroll_adjustments payroll_adjustments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_adjustments
    ADD CONSTRAINT payroll_adjustments_pkey PRIMARY KEY (id);


--
-- Name: payroll payroll_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll
    ADD CONSTRAINT payroll_pkey PRIMARY KEY (id);


--
-- Name: salary_slips salary_slips_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.salary_slips
    ADD CONSTRAINT salary_slips_pkey PRIMARY KEY (id);


--
-- Name: salary_structures salary_structures_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.salary_structures
    ADD CONSTRAINT salary_structures_pkey PRIMARY KEY (id);


--
-- Name: shifts shifts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.shifts
    ADD CONSTRAINT shifts_pkey PRIMARY KEY (id);


--
-- Name: attendance unique_employee_attendance; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attendance
    ADD CONSTRAINT unique_employee_attendance UNIQUE (employee_id, attendance_date);


--
-- Name: payroll_adjustments unique_payroll_adjustment; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_adjustments
    ADD CONSTRAINT unique_payroll_adjustment UNIQUE (employee_id, payroll_month, payroll_year);


--
-- Name: payroll unique_payroll_month; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll
    ADD CONSTRAINT unique_payroll_month UNIQUE (employee_id, payroll_month, payroll_year);


--
-- Name: employees unique_phone; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.employees
    ADD CONSTRAINT unique_phone UNIQUE (phone);


--
-- Name: salary_slips unique_salary_slip; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.salary_slips
    ADD CONSTRAINT unique_salary_slip UNIQUE (payroll_id);


--
-- Name: attendance_machine_punches uq_attendance_machine_punch; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attendance_machine_punches
    ADD CONSTRAINT uq_attendance_machine_punch UNIQUE (device_id, source_table, device_log_id);


--
-- Name: attendance_machine_sqlserver_cursors uq_attendance_machine_sqlserver_cursor_device; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attendance_machine_sqlserver_cursors
    ADD CONSTRAINT uq_attendance_machine_sqlserver_cursor_device UNIQUE (device_serial);


--
-- Name: attendance_machine_sqlserver_punches uq_attendance_machine_sqlserver_punch; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attendance_machine_sqlserver_punches
    ADD CONSTRAINT uq_attendance_machine_sqlserver_punch UNIQUE (source_table, source_record_key);


--
-- Name: attendance_machine_sync_cursors uq_attendance_machine_sync_cursor_device; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attendance_machine_sync_cursors
    ADD CONSTRAINT uq_attendance_machine_sync_cursor_device UNIQUE (device_id);


--
-- Name: users users_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_pkey PRIMARY KEY (id);


--
-- Name: users users_username_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_username_key UNIQUE (username);


--
-- Name: uq_attendance_machine_punch_sqlserver; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_attendance_machine_punch_sqlserver ON public.attendance_machine_punches USING btree (source_table, source_record_key) WHERE (source_record_key IS NOT NULL);


--
-- Name: attendance attendance_employee_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attendance
    ADD CONSTRAINT attendance_employee_id_fkey FOREIGN KEY (employee_id) REFERENCES public.employees(id);


--
-- Name: employee_addresses employee_addresses_employee_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.employee_addresses
    ADD CONSTRAINT employee_addresses_employee_id_fkey FOREIGN KEY (employee_id) REFERENCES public.employees(id) ON DELETE CASCADE;


--
-- Name: employee_attendance_machine_mappings employee_attendance_machine_mappings_employee_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.employee_attendance_machine_mappings
    ADD CONSTRAINT employee_attendance_machine_mappings_employee_id_fkey FOREIGN KEY (employee_id) REFERENCES public.employees(id) ON DELETE CASCADE;


--
-- Name: employee_bank_details employee_bank_details_employee_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.employee_bank_details
    ADD CONSTRAINT employee_bank_details_employee_id_fkey FOREIGN KEY (employee_id) REFERENCES public.employees(id) ON DELETE CASCADE;


--
-- Name: employee_employment_details employee_employment_details_employee_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.employee_employment_details
    ADD CONSTRAINT employee_employment_details_employee_id_fkey FOREIGN KEY (employee_id) REFERENCES public.employees(id) ON DELETE CASCADE;


--
-- Name: employee_shift_assignments employee_shift_assignments_employee_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.employee_shift_assignments
    ADD CONSTRAINT employee_shift_assignments_employee_id_fkey FOREIGN KEY (employee_id) REFERENCES public.employees(id);


--
-- Name: employee_shift_assignments employee_shift_assignments_shift_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.employee_shift_assignments
    ADD CONSTRAINT employee_shift_assignments_shift_id_fkey FOREIGN KEY (shift_id) REFERENCES public.shifts(id);


--
-- Name: employee_shifts employee_shifts_employee_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.employee_shifts
    ADD CONSTRAINT employee_shifts_employee_id_fkey FOREIGN KEY (employee_id) REFERENCES public.employees(id);


--
-- Name: employee_shifts employee_shifts_shift_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.employee_shifts
    ADD CONSTRAINT employee_shifts_shift_id_fkey FOREIGN KEY (shift_id) REFERENCES public.shifts(id);


--
-- Name: employee_weekly_offs employee_weekly_offs_employee_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.employee_weekly_offs
    ADD CONSTRAINT employee_weekly_offs_employee_id_fkey FOREIGN KEY (employee_id) REFERENCES public.employees(id) ON DELETE CASCADE;


--
-- Name: employees employees_department_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.employees
    ADD CONSTRAINT employees_department_id_fkey FOREIGN KEY (department_id) REFERENCES public.departments(id);


--
-- Name: attendance_machine_punches fk_attendance_machine_punch_employee; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attendance_machine_punches
    ADD CONSTRAINT fk_attendance_machine_punch_employee FOREIGN KEY (employee_id) REFERENCES public.employees(id);


--
-- Name: attendance_machine_sqlserver_punches fk_attendance_machine_sqlserver_punch_employee; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attendance_machine_sqlserver_punches
    ADD CONSTRAINT fk_attendance_machine_sqlserver_punch_employee FOREIGN KEY (employee_id) REFERENCES public.employees(id);


--
-- Name: employee_personal_details fk_employee_personal; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.employee_personal_details
    ADD CONSTRAINT fk_employee_personal FOREIGN KEY (employee_id) REFERENCES public.employees(id) ON DELETE CASCADE;


--
-- Name: leave_requests leave_requests_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.leave_requests
    ADD CONSTRAINT leave_requests_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES public.users(id);


--
-- Name: leave_requests leave_requests_employee_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.leave_requests
    ADD CONSTRAINT leave_requests_employee_id_fkey FOREIGN KEY (employee_id) REFERENCES public.employees(id);


--
-- Name: payroll_adjustments payroll_adjustments_employee_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_adjustments
    ADD CONSTRAINT payroll_adjustments_employee_id_fkey FOREIGN KEY (employee_id) REFERENCES public.employees(id) ON DELETE CASCADE;


--
-- Name: payroll payroll_employee_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll
    ADD CONSTRAINT payroll_employee_id_fkey FOREIGN KEY (employee_id) REFERENCES public.employees(id);


--
-- Name: salary_slips salary_slips_payroll_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.salary_slips
    ADD CONSTRAINT salary_slips_payroll_id_fkey FOREIGN KEY (payroll_id) REFERENCES public.payroll(id);


--
-- Name: salary_structures salary_structures_employee_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.salary_structures
    ADD CONSTRAINT salary_structures_employee_id_fkey FOREIGN KEY (employee_id) REFERENCES public.employees(id);


--
-- Name: users users_employee_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_employee_id_fkey FOREIGN KEY (employee_id) REFERENCES public.employees(id);


--
-- PostgreSQL database dump complete
--





-- ============================================================================
-- SECTION 2: STANDALONE SCHEMA EXTENSIONS
-- Multi-User Audit Logs (from backend/addMultiUserAudit.sql)
-- ============================================================================

-- =========================================================
-- StaffCore Multi-User + Audit Log
-- Database Change
-- =========================================================

-- ---------------------------------------------------------
-- 1. Allow owner accounts to be activated/deactivated
-- ---------------------------------------------------------

ALTER TABLE public.users
ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE;


-- ---------------------------------------------------------
-- 2. Audit Logs
-- ---------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.audit_logs (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,

    user_id INTEGER NOT NULL,

    action VARCHAR(50) NOT NULL,

    module VARCHAR(100) NOT NULL,

    record_id INTEGER,

    details TEXT,

    created_at TIMESTAMP WITHOUT TIME ZONE NOT NULL
        DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT audit_logs_user_id_fkey
        FOREIGN KEY (user_id)
        REFERENCES public.users(id)
        ON DELETE RESTRICT
);


-- ---------------------------------------------------------
-- 3. Audit Log indexes
-- ---------------------------------------------------------

CREATE INDEX IF NOT EXISTS idx_audit_logs_user_id
    ON public.audit_logs(user_id);

CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at
    ON public.audit_logs(created_at);

CREATE INDEX IF NOT EXISTS idx_audit_logs_module
    ON public.audit_logs(module);

CREATE INDEX IF NOT EXISTS idx_audit_logs_action
    ON public.audit_logs(action);


-- ============================================================================
-- SECTION 3: STANDALONE SCHEMA EXTENSIONS
-- Employee Daily Duties (from backend/addEmployeeDailyDuties.sql)
-- ============================================================================

CREATE TABLE public.employee_daily_duties (
    id integer NOT NULL,
    employee_id integer NOT NULL,
    shift_id integer NOT NULL,
    duty_date date NOT NULL,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);

CREATE SEQUENCE public.employee_daily_duties_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.employee_daily_duties_id_seq
    OWNED BY public.employee_daily_duties.id;

ALTER TABLE ONLY public.employee_daily_duties
    ALTER COLUMN id SET DEFAULT nextval(
        'public.employee_daily_duties_id_seq'::regclass
    );

ALTER TABLE ONLY public.employee_daily_duties
    ADD CONSTRAINT employee_daily_duties_pkey
    PRIMARY KEY (id);

ALTER TABLE ONLY public.employee_daily_duties
    ADD CONSTRAINT employee_daily_duties_unique_employee_date
    UNIQUE (employee_id, duty_date);

ALTER TABLE ONLY public.employee_daily_duties
    ADD CONSTRAINT employee_daily_duties_employee_id_fkey
    FOREIGN KEY (employee_id)
    REFERENCES public.employees(id)
    ON DELETE CASCADE;

ALTER TABLE ONLY public.employee_daily_duties
    ADD CONSTRAINT employee_daily_duties_shift_id_fkey
    FOREIGN KEY (shift_id)
    REFERENCES public.shifts(id);


-- Down Migration
-- ============================================================================
-- BASELINE ROLLBACK SAFEGUARD
-- The baseline represents the fundamental operational tables of the hospital.
-- Reversing this baseline would drop patient, employee, and clinical data.
-- No destructive DROP TABLE or DROP SCHEMA statements are defined here.
-- Raising an exception causes node-pg-migrate (in singleTransaction mode)
-- to abort and roll back the transaction, leaving the database unmodified.
-- ============================================================================
DO $$
BEGIN
    RAISE EXCEPTION 'Rollback of 001_baseline_schema is disabled to prevent catastrophic data loss.';
END $$;
