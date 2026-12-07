export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type Database = {
  graphql_public: {
    Tables: {
      [_ in never]: never;
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      graphql: {
        Args: { extensions?: Json; operationName?: string; query?: string; variables?: Json };
        Returns: Json;
      };
    };
    Enums: {
      [_ in never]: never;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
  public: {
    Tables: {
      ai_usage_events: {
        Row: {
          cost_micro_usd: number;
          created_at: string;
          id: number;
          input_tokens: number;
          model: string;
          output_tokens: number;
          pre_consultation_id: string | null;
          purpose: string;
        };
        ComputedFields: never;
        Insert: {
          cost_micro_usd?: number;
          created_at?: string;
          id?: never;
          input_tokens?: number;
          model: string;
          output_tokens?: number;
          pre_consultation_id?: string | null;
          purpose: string;
        };
        Update: {
          cost_micro_usd?: number;
          created_at?: string;
          id?: never;
          input_tokens?: number;
          model?: string;
          output_tokens?: number;
          pre_consultation_id?: string | null;
          purpose?: string;
        };
        Relationships: [
          {
            foreignKeyName: "ai_usage_events_pre_consultation_id_fkey";
            columns: ["pre_consultation_id"];
            isOneToOne: false;
            referencedRelation: "pre_consultations";
            referencedColumns: ["id"];
          },
        ];
      };
      allergies: {
        Row: {
          created_at: string;
          encounter_id: string | null;
          hospital_id: string;
          id: string;
          patient_id: string;
          reaction: string | null;
          recorded_by: string;
          reported_allergy_id: string | null;
          severity: Database["public"]["Enums"]["symptom_severity"];
          substance: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          encounter_id?: string | null;
          hospital_id: string;
          id?: string;
          patient_id: string;
          reaction?: string | null;
          recorded_by: string;
          reported_allergy_id?: string | null;
          severity?: Database["public"]["Enums"]["symptom_severity"];
          substance: string;
        };
        Update: {
          created_at?: string;
          encounter_id?: string | null;
          hospital_id?: string;
          id?: string;
          patient_id?: string;
          reaction?: string | null;
          recorded_by?: string;
          reported_allergy_id?: string | null;
          severity?: Database["public"]["Enums"]["symptom_severity"];
          substance?: string;
        };
        Relationships: [
          {
            foreignKeyName: "allergies_encounter_id_fkey";
            columns: ["encounter_id"];
            isOneToOne: false;
            referencedRelation: "encounters";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "allergies_hospital_id_fkey";
            columns: ["hospital_id"];
            isOneToOne: false;
            referencedRelation: "hospitals";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "allergies_patient_id_fkey";
            columns: ["patient_id"];
            isOneToOne: false;
            referencedRelation: "patient_profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "allergies_recorded_by_fkey";
            columns: ["recorded_by"];
            isOneToOne: false;
            referencedRelation: "clinician_directory";
            referencedColumns: ["user_id"];
          },
          {
            foreignKeyName: "allergies_recorded_by_fkey";
            columns: ["recorded_by"];
            isOneToOne: false;
            referencedRelation: "doctor_profiles";
            referencedColumns: ["user_id"];
          },
          {
            foreignKeyName: "allergies_reported_allergy_id_fkey";
            columns: ["reported_allergy_id"];
            isOneToOne: false;
            referencedRelation: "reported_allergies";
            referencedColumns: ["id"];
          },
        ];
      };
      allergy_status_changes: {
        Row: {
          allergy_id: string;
          changed_by: string;
          created_at: string;
          hospital_id: string;
          id: string;
          kind: Database["public"]["Enums"]["record_change_kind"];
          patient_id: string;
          reason: string;
        };
        ComputedFields: never;
        Insert: {
          allergy_id: string;
          changed_by: string;
          created_at?: string;
          hospital_id: string;
          id?: string;
          kind: Database["public"]["Enums"]["record_change_kind"];
          patient_id: string;
          reason: string;
        };
        Update: {
          allergy_id?: string;
          changed_by?: string;
          created_at?: string;
          hospital_id?: string;
          id?: string;
          kind?: Database["public"]["Enums"]["record_change_kind"];
          patient_id?: string;
          reason?: string;
        };
        Relationships: [
          {
            foreignKeyName: "allergy_status_changes_allergy_id_fkey";
            columns: ["allergy_id"];
            isOneToOne: true;
            referencedRelation: "allergies";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "allergy_status_changes_changed_by_fkey";
            columns: ["changed_by"];
            isOneToOne: false;
            referencedRelation: "clinician_directory";
            referencedColumns: ["user_id"];
          },
          {
            foreignKeyName: "allergy_status_changes_changed_by_fkey";
            columns: ["changed_by"];
            isOneToOne: false;
            referencedRelation: "doctor_profiles";
            referencedColumns: ["user_id"];
          },
          {
            foreignKeyName: "allergy_status_changes_hospital_id_fkey";
            columns: ["hospital_id"];
            isOneToOne: false;
            referencedRelation: "hospitals";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "allergy_status_changes_patient_id_fkey";
            columns: ["patient_id"];
            isOneToOne: false;
            referencedRelation: "patient_profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      appointments: {
        Row: {
          cancellation_reason: string | null;
          cancelled_at: string | null;
          cancelled_by: string | null;
          checked_in_at: string | null;
          completed_at: string | null;
          created_at: string;
          created_by: string;
          created_via: Database["public"]["Enums"]["appointment_created_via"];
          department_id: string | null;
          doctor_id: string | null;
          ends_at: string | null;
          hospital_id: string;
          id: string;
          patient_id: string;
          preferred_date: string | null;
          preferred_period: Database["public"]["Enums"]["day_period"] | null;
          reason: string | null;
          started_at: string | null;
          starts_at: string | null;
          status: Database["public"]["Enums"]["appointment_status"];
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          cancellation_reason?: string | null;
          cancelled_at?: string | null;
          cancelled_by?: string | null;
          checked_in_at?: string | null;
          completed_at?: string | null;
          created_at?: string;
          created_by: string;
          created_via: Database["public"]["Enums"]["appointment_created_via"];
          department_id?: string | null;
          doctor_id?: string | null;
          ends_at?: string | null;
          hospital_id: string;
          id?: string;
          patient_id: string;
          preferred_date?: string | null;
          preferred_period?: Database["public"]["Enums"]["day_period"] | null;
          reason?: string | null;
          started_at?: string | null;
          starts_at?: string | null;
          status: Database["public"]["Enums"]["appointment_status"];
          updated_at?: string;
        };
        Update: {
          cancellation_reason?: string | null;
          cancelled_at?: string | null;
          cancelled_by?: string | null;
          checked_in_at?: string | null;
          completed_at?: string | null;
          created_at?: string;
          created_by?: string;
          created_via?: Database["public"]["Enums"]["appointment_created_via"];
          department_id?: string | null;
          doctor_id?: string | null;
          ends_at?: string | null;
          hospital_id?: string;
          id?: string;
          patient_id?: string;
          preferred_date?: string | null;
          preferred_period?: Database["public"]["Enums"]["day_period"] | null;
          reason?: string | null;
          started_at?: string | null;
          starts_at?: string | null;
          status?: Database["public"]["Enums"]["appointment_status"];
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "appointments_cancelled_by_fkey";
            columns: ["cancelled_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "appointments_created_by_fkey";
            columns: ["created_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "appointments_department_id_fkey";
            columns: ["department_id"];
            isOneToOne: false;
            referencedRelation: "departments";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "appointments_doctor_id_fkey";
            columns: ["doctor_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "appointments_hospital_id_fkey";
            columns: ["hospital_id"];
            isOneToOne: false;
            referencedRelation: "hospitals";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "appointments_patient_id_fkey";
            columns: ["patient_id"];
            isOneToOne: false;
            referencedRelation: "patient_profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      audit_logs: {
        Row: {
          action: string;
          actor_id: string | null;
          chain_seq: number;
          created_at: string;
          entity: string;
          entity_id: string | null;
          hospital_id: string | null;
          id: number;
          metadata: NonNullable<Json>;
          patient_id: string | null;
          prev_hash: string;
          row_hash: string;
        };
        ComputedFields: never;
        Insert: {
          action: string;
          actor_id?: string | null;
          chain_seq: number;
          created_at?: string;
          entity: string;
          entity_id?: string | null;
          hospital_id?: string | null;
          id?: never;
          metadata?: NonNullable<Json>;
          patient_id?: string | null;
          prev_hash: string;
          row_hash: string;
        };
        Update: {
          action?: string;
          actor_id?: string | null;
          chain_seq?: number;
          created_at?: string;
          entity?: string;
          entity_id?: string | null;
          hospital_id?: string | null;
          id?: never;
          metadata?: NonNullable<Json>;
          patient_id?: string | null;
          prev_hash?: string;
          row_hash?: string;
        };
        Relationships: [
          {
            foreignKeyName: "audit_logs_actor_id_fkey";
            columns: ["actor_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "audit_logs_hospital_id_fkey";
            columns: ["hospital_id"];
            isOneToOne: false;
            referencedRelation: "hospitals";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "audit_logs_patient_id_fkey";
            columns: ["patient_id"];
            isOneToOne: false;
            referencedRelation: "patient_profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      body_marks: {
        Row: {
          created_at: string;
          created_by: string;
          encounter_id: string | null;
          hospital_id: string;
          id: string;
          kind: Database["public"]["Enums"]["body_mark_kind"];
          note: string | null;
          patient_id: string;
          pre_consultation_id: string | null;
          region: string;
          side: Database["public"]["Enums"]["body_side"] | null;
          source: Database["public"]["Enums"]["record_reporter"];
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          created_by: string;
          encounter_id?: string | null;
          hospital_id: string;
          id?: string;
          kind: Database["public"]["Enums"]["body_mark_kind"];
          note?: string | null;
          patient_id: string;
          pre_consultation_id?: string | null;
          region: string;
          side?: Database["public"]["Enums"]["body_side"] | null;
          source: Database["public"]["Enums"]["record_reporter"];
        };
        Update: {
          created_at?: string;
          created_by?: string;
          encounter_id?: string | null;
          hospital_id?: string;
          id?: string;
          kind?: Database["public"]["Enums"]["body_mark_kind"];
          note?: string | null;
          patient_id?: string;
          pre_consultation_id?: string | null;
          region?: string;
          side?: Database["public"]["Enums"]["body_side"] | null;
          source?: Database["public"]["Enums"]["record_reporter"];
        };
        Relationships: [
          {
            foreignKeyName: "body_marks_created_by_fkey";
            columns: ["created_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "body_marks_encounter_id_fkey";
            columns: ["encounter_id"];
            isOneToOne: false;
            referencedRelation: "encounters";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "body_marks_hospital_id_fkey";
            columns: ["hospital_id"];
            isOneToOne: false;
            referencedRelation: "hospitals";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "body_marks_patient_id_fkey";
            columns: ["patient_id"];
            isOneToOne: false;
            referencedRelation: "patient_profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "body_marks_pre_consultation_id_fkey";
            columns: ["pre_consultation_id"];
            isOneToOne: false;
            referencedRelation: "pre_consultations";
            referencedColumns: ["id"];
          },
        ];
      };
      care_assignments: {
        Row: {
          assigned_by: string | null;
          created_at: string;
          doctor_id: string;
          ends_at: string | null;
          hospital_id: string;
          id: string;
          patient_id: string;
          starts_at: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          assigned_by?: string | null;
          created_at?: string;
          doctor_id: string;
          ends_at?: string | null;
          hospital_id: string;
          id?: string;
          patient_id: string;
          starts_at?: string;
          updated_at?: string;
        };
        Update: {
          assigned_by?: string | null;
          created_at?: string;
          doctor_id?: string;
          ends_at?: string | null;
          hospital_id?: string;
          id?: string;
          patient_id?: string;
          starts_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "care_assignments_assigned_by_fkey";
            columns: ["assigned_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "care_assignments_doctor_id_fkey";
            columns: ["doctor_id"];
            isOneToOne: false;
            referencedRelation: "clinician_directory";
            referencedColumns: ["user_id"];
          },
          {
            foreignKeyName: "care_assignments_doctor_id_fkey";
            columns: ["doctor_id"];
            isOneToOne: false;
            referencedRelation: "doctor_profiles";
            referencedColumns: ["user_id"];
          },
          {
            foreignKeyName: "care_assignments_hospital_id_fkey";
            columns: ["hospital_id"];
            isOneToOne: false;
            referencedRelation: "hospitals";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "care_assignments_patient_id_fkey";
            columns: ["patient_id"];
            isOneToOne: false;
            referencedRelation: "patient_profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      consent_policies: {
        Row: {
          body: string;
          created_at: string;
          effective_from: string;
          id: string;
          jurisdiction_code: string;
          kind: Database["public"]["Enums"]["policy_kind"];
          locale: string;
          summary: string;
          title: string;
          version: number;
        };
        ComputedFields: never;
        Insert: {
          body: string;
          created_at?: string;
          effective_from?: string;
          id?: string;
          jurisdiction_code: string;
          kind: Database["public"]["Enums"]["policy_kind"];
          locale: string;
          summary: string;
          title: string;
          version: number;
        };
        Update: {
          body?: string;
          created_at?: string;
          effective_from?: string;
          id?: string;
          jurisdiction_code?: string;
          kind?: Database["public"]["Enums"]["policy_kind"];
          locale?: string;
          summary?: string;
          title?: string;
          version?: number;
        };
        Relationships: [
          {
            foreignKeyName: "consent_policies_jurisdiction_code_fkey";
            columns: ["jurisdiction_code"];
            isOneToOne: false;
            referencedRelation: "jurisdictions";
            referencedColumns: ["code"];
          },
        ];
      };
      conversations: {
        Row: {
          close_note: string | null;
          closed_at: string | null;
          closed_by: string | null;
          created_at: string;
          created_by: string;
          hospital_id: string;
          id: string;
          last_message_at: string;
          last_sender: Database["public"]["Enums"]["message_sender"];
          patient_id: string;
          status: Database["public"]["Enums"]["conversation_status"];
          subject: string;
          urgent: boolean;
        };
        ComputedFields: never;
        Insert: {
          close_note?: string | null;
          closed_at?: string | null;
          closed_by?: string | null;
          created_at?: string;
          created_by: string;
          hospital_id: string;
          id?: string;
          last_message_at?: string;
          last_sender?: Database["public"]["Enums"]["message_sender"];
          patient_id: string;
          status?: Database["public"]["Enums"]["conversation_status"];
          subject: string;
          urgent?: boolean;
        };
        Update: {
          close_note?: string | null;
          closed_at?: string | null;
          closed_by?: string | null;
          created_at?: string;
          created_by?: string;
          hospital_id?: string;
          id?: string;
          last_message_at?: string;
          last_sender?: Database["public"]["Enums"]["message_sender"];
          patient_id?: string;
          status?: Database["public"]["Enums"]["conversation_status"];
          subject?: string;
          urgent?: boolean;
        };
        Relationships: [
          {
            foreignKeyName: "conversations_closed_by_fkey";
            columns: ["closed_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "conversations_created_by_fkey";
            columns: ["created_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "conversations_hospital_id_fkey";
            columns: ["hospital_id"];
            isOneToOne: false;
            referencedRelation: "hospitals";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "conversations_patient_id_fkey";
            columns: ["patient_id"];
            isOneToOne: false;
            referencedRelation: "patient_profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      data_subject_requests: {
        Row: {
          created_at: string;
          created_by: string;
          details: string;
          due_at: string;
          hospital_id: string | null;
          id: string;
          kind: Database["public"]["Enums"]["data_request_kind"];
          patient_id: string;
          refusal_proposed_at: string | null;
          refusal_proposed_by: string | null;
          refusal_proposed_response: string | null;
          resource_id: string | null;
          resource_type: Database["public"]["Enums"]["record_resource_type"] | null;
          responded_at: string | null;
          responded_by: string | null;
          response: string | null;
          status: Database["public"]["Enums"]["data_request_status"];
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          created_by: string;
          details: string;
          due_at: string;
          hospital_id?: string | null;
          id?: string;
          kind: Database["public"]["Enums"]["data_request_kind"];
          patient_id: string;
          refusal_proposed_at?: string | null;
          refusal_proposed_by?: string | null;
          refusal_proposed_response?: string | null;
          resource_id?: string | null;
          resource_type?: Database["public"]["Enums"]["record_resource_type"] | null;
          responded_at?: string | null;
          responded_by?: string | null;
          response?: string | null;
          status?: Database["public"]["Enums"]["data_request_status"];
        };
        Update: {
          created_at?: string;
          created_by?: string;
          details?: string;
          due_at?: string;
          hospital_id?: string | null;
          id?: string;
          kind?: Database["public"]["Enums"]["data_request_kind"];
          patient_id?: string;
          refusal_proposed_at?: string | null;
          refusal_proposed_by?: string | null;
          refusal_proposed_response?: string | null;
          resource_id?: string | null;
          resource_type?: Database["public"]["Enums"]["record_resource_type"] | null;
          responded_at?: string | null;
          responded_by?: string | null;
          response?: string | null;
          status?: Database["public"]["Enums"]["data_request_status"];
        };
        Relationships: [
          {
            foreignKeyName: "data_subject_requests_created_by_fkey";
            columns: ["created_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "data_subject_requests_hospital_id_fkey";
            columns: ["hospital_id"];
            isOneToOne: false;
            referencedRelation: "hospitals";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "data_subject_requests_patient_id_fkey";
            columns: ["patient_id"];
            isOneToOne: false;
            referencedRelation: "patient_profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "data_subject_requests_refusal_proposed_by_fkey";
            columns: ["refusal_proposed_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "data_subject_requests_responded_by_fkey";
            columns: ["responded_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      departments: {
        Row: {
          active: boolean;
          created_at: string;
          hospital_id: string;
          id: string;
          name: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          active?: boolean;
          created_at?: string;
          hospital_id: string;
          id?: string;
          name: string;
          updated_at?: string;
        };
        Update: {
          active?: boolean;
          created_at?: string;
          hospital_id?: string;
          id?: string;
          name?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "departments_hospital_id_fkey";
            columns: ["hospital_id"];
            isOneToOne: false;
            referencedRelation: "hospitals";
            referencedColumns: ["id"];
          },
        ];
      };
      diagnoses: {
        Row: {
          created_at: string;
          created_by: string;
          description: string;
          encounter_id: string;
          hospital_id: string;
          icd10_code: string | null;
          id: string;
          notes: string | null;
          patient_id: string;
          status: Database["public"]["Enums"]["diagnosis_status"];
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          created_by: string;
          description: string;
          encounter_id: string;
          hospital_id: string;
          icd10_code?: string | null;
          id?: string;
          notes?: string | null;
          patient_id: string;
          status?: Database["public"]["Enums"]["diagnosis_status"];
        };
        Update: {
          created_at?: string;
          created_by?: string;
          description?: string;
          encounter_id?: string;
          hospital_id?: string;
          icd10_code?: string | null;
          id?: string;
          notes?: string | null;
          patient_id?: string;
          status?: Database["public"]["Enums"]["diagnosis_status"];
        };
        Relationships: [
          {
            foreignKeyName: "diagnoses_created_by_fkey";
            columns: ["created_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "diagnoses_encounter_id_fkey";
            columns: ["encounter_id"];
            isOneToOne: false;
            referencedRelation: "encounters";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "diagnoses_hospital_id_fkey";
            columns: ["hospital_id"];
            isOneToOne: false;
            referencedRelation: "hospitals";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "diagnoses_patient_id_fkey";
            columns: ["patient_id"];
            isOneToOne: false;
            referencedRelation: "patient_profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      doctor_licences: {
        Row: {
          authority_id: string | null;
          doctor_id: string;
          document_path: string | null;
          expires_on: string;
          id: string;
          issued_on: string | null;
          jurisdiction_code: string;
          licence_number: string;
          licensing_body: string;
          submitted_at: string;
          submitted_by: string;
        };
        ComputedFields: never;
        Insert: {
          authority_id?: string | null;
          doctor_id: string;
          document_path?: string | null;
          expires_on: string;
          id?: string;
          issued_on?: string | null;
          jurisdiction_code: string;
          licence_number: string;
          licensing_body: string;
          submitted_at?: string;
          submitted_by: string;
        };
        Update: {
          authority_id?: string | null;
          doctor_id?: string;
          document_path?: string | null;
          expires_on?: string;
          id?: string;
          issued_on?: string | null;
          jurisdiction_code?: string;
          licence_number?: string;
          licensing_body?: string;
          submitted_at?: string;
          submitted_by?: string;
        };
        Relationships: [
          {
            foreignKeyName: "doctor_licences_authority_id_fkey";
            columns: ["authority_id"];
            isOneToOne: false;
            referencedRelation: "licensing_authorities";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "doctor_licences_doctor_id_fkey";
            columns: ["doctor_id"];
            isOneToOne: false;
            referencedRelation: "clinician_directory";
            referencedColumns: ["user_id"];
          },
          {
            foreignKeyName: "doctor_licences_doctor_id_fkey";
            columns: ["doctor_id"];
            isOneToOne: false;
            referencedRelation: "doctor_profiles";
            referencedColumns: ["user_id"];
          },
          {
            foreignKeyName: "doctor_licences_jurisdiction_code_fkey";
            columns: ["jurisdiction_code"];
            isOneToOne: false;
            referencedRelation: "jurisdictions";
            referencedColumns: ["code"];
          },
          {
            foreignKeyName: "doctor_licences_submitted_by_fkey";
            columns: ["submitted_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      doctor_profiles: {
        Row: {
          created_at: string;
          specialty: string | null;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          specialty?: string | null;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          specialty?: string | null;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "doctor_profiles_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: true;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      doctor_schedules: {
        Row: {
          created_at: string;
          created_by: string;
          department_id: string | null;
          doctor_id: string;
          end_time: string;
          ended_at: string | null;
          ended_by: string | null;
          hospital_id: string;
          id: string;
          slot_minutes: number;
          start_time: string;
          valid_from: string;
          valid_to: string | null;
          weekday: number;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          created_by: string;
          department_id?: string | null;
          doctor_id: string;
          end_time: string;
          ended_at?: string | null;
          ended_by?: string | null;
          hospital_id: string;
          id?: string;
          slot_minutes: number;
          start_time: string;
          valid_from?: string;
          valid_to?: string | null;
          weekday: number;
        };
        Update: {
          created_at?: string;
          created_by?: string;
          department_id?: string | null;
          doctor_id?: string;
          end_time?: string;
          ended_at?: string | null;
          ended_by?: string | null;
          hospital_id?: string;
          id?: string;
          slot_minutes?: number;
          start_time?: string;
          valid_from?: string;
          valid_to?: string | null;
          weekday?: number;
        };
        Relationships: [
          {
            foreignKeyName: "doctor_schedules_created_by_fkey";
            columns: ["created_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "doctor_schedules_department_id_fkey";
            columns: ["department_id"];
            isOneToOne: false;
            referencedRelation: "departments";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "doctor_schedules_doctor_id_fkey";
            columns: ["doctor_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "doctor_schedules_ended_by_fkey";
            columns: ["ended_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "doctor_schedules_hospital_id_fkey";
            columns: ["hospital_id"];
            isOneToOne: false;
            referencedRelation: "hospitals";
            referencedColumns: ["id"];
          },
        ];
      };
      documents: {
        Row: {
          available_at: string | null;
          category: Database["public"]["Enums"]["document_category"];
          created_at: string;
          encounter_id: string | null;
          hospital_id: string | null;
          id: string;
          mime_type: string;
          patient_id: string;
          scan_engine: string | null;
          scan_signature: string | null;
          scanned_at: string | null;
          size_bytes: number;
          status: Database["public"]["Enums"]["document_status"];
          storage_path: string;
          title: string;
          uploaded_by: string;
          uploader: Database["public"]["Enums"]["record_reporter"];
          withdrawn_at: string | null;
          withdrawn_reason: string | null;
        };
        ComputedFields: never;
        Insert: {
          available_at?: string | null;
          category: Database["public"]["Enums"]["document_category"];
          created_at?: string;
          encounter_id?: string | null;
          hospital_id?: string | null;
          id?: string;
          mime_type: string;
          patient_id: string;
          scan_engine?: string | null;
          scan_signature?: string | null;
          scanned_at?: string | null;
          size_bytes: number;
          status?: Database["public"]["Enums"]["document_status"];
          storage_path: string;
          title: string;
          uploaded_by: string;
          uploader: Database["public"]["Enums"]["record_reporter"];
          withdrawn_at?: string | null;
          withdrawn_reason?: string | null;
        };
        Update: {
          available_at?: string | null;
          category?: Database["public"]["Enums"]["document_category"];
          created_at?: string;
          encounter_id?: string | null;
          hospital_id?: string | null;
          id?: string;
          mime_type?: string;
          patient_id?: string;
          scan_engine?: string | null;
          scan_signature?: string | null;
          scanned_at?: string | null;
          size_bytes?: number;
          status?: Database["public"]["Enums"]["document_status"];
          storage_path?: string;
          title?: string;
          uploaded_by?: string;
          uploader?: Database["public"]["Enums"]["record_reporter"];
          withdrawn_at?: string | null;
          withdrawn_reason?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "documents_encounter_id_fkey";
            columns: ["encounter_id"];
            isOneToOne: false;
            referencedRelation: "encounters";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "documents_hospital_id_fkey";
            columns: ["hospital_id"];
            isOneToOne: false;
            referencedRelation: "hospitals";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "documents_patient_id_fkey";
            columns: ["patient_id"];
            isOneToOne: false;
            referencedRelation: "patient_profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "documents_uploaded_by_fkey";
            columns: ["uploaded_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      emergency_access_reviews: {
        Row: {
          id: string;
          notes: string | null;
          outcome: Database["public"]["Enums"]["emergency_review_outcome"];
          reviewed_at: string;
          reviewer_id: string;
          session_id: string;
        };
        ComputedFields: never;
        Insert: {
          id?: string;
          notes?: string | null;
          outcome: Database["public"]["Enums"]["emergency_review_outcome"];
          reviewed_at?: string;
          reviewer_id: string;
          session_id: string;
        };
        Update: {
          id?: string;
          notes?: string | null;
          outcome?: Database["public"]["Enums"]["emergency_review_outcome"];
          reviewed_at?: string;
          reviewer_id?: string;
          session_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "emergency_access_reviews_reviewer_id_fkey";
            columns: ["reviewer_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "emergency_access_reviews_session_id_fkey";
            columns: ["session_id"];
            isOneToOne: true;
            referencedRelation: "record_access_sessions";
            referencedColumns: ["id"];
          },
        ];
      };
      emergency_resources: {
        Row: {
          active: boolean;
          created_at: string;
          hospital_id: string | null;
          id: string;
          instructions: NonNullable<Json>;
          jurisdiction_code: string;
          label: string;
          phone: string | null;
          source: string | null;
          updated_at: string;
          verified_at: string | null;
          verified_by: string | null;
        };
        ComputedFields: never;
        Insert: {
          active?: boolean;
          created_at?: string;
          hospital_id?: string | null;
          id?: string;
          instructions?: NonNullable<Json>;
          jurisdiction_code: string;
          label: string;
          phone?: string | null;
          source?: string | null;
          updated_at?: string;
          verified_at?: string | null;
          verified_by?: string | null;
        };
        Update: {
          active?: boolean;
          created_at?: string;
          hospital_id?: string | null;
          id?: string;
          instructions?: NonNullable<Json>;
          jurisdiction_code?: string;
          label?: string;
          phone?: string | null;
          source?: string | null;
          updated_at?: string;
          verified_at?: string | null;
          verified_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "emergency_resources_hospital_id_fkey";
            columns: ["hospital_id"];
            isOneToOne: false;
            referencedRelation: "hospitals";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "emergency_resources_jurisdiction_code_fkey";
            columns: ["jurisdiction_code"];
            isOneToOne: false;
            referencedRelation: "jurisdictions";
            referencedColumns: ["code"];
          },
          {
            foreignKeyName: "emergency_resources_verified_by_fkey";
            columns: ["verified_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      encounters: {
        Row: {
          amendment_reason: string | null;
          amends_id: string | null;
          appointment_id: string | null;
          assessment: string | null;
          created_at: string;
          doctor_id: string;
          examination: string | null;
          follow_up: string | null;
          history: string | null;
          hospital_id: string;
          id: string;
          patient_id: string;
          patient_summary: string | null;
          plan: string | null;
          pre_consultation_id: string | null;
          reason_for_visit: string | null;
          report_reviewed_at: string | null;
          signed_at: string | null;
          started_at: string;
          status: Database["public"]["Enums"]["encounter_status"];
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          amendment_reason?: string | null;
          amends_id?: string | null;
          appointment_id?: string | null;
          assessment?: string | null;
          created_at?: string;
          doctor_id: string;
          examination?: string | null;
          follow_up?: string | null;
          history?: string | null;
          hospital_id: string;
          id?: string;
          patient_id: string;
          patient_summary?: string | null;
          plan?: string | null;
          pre_consultation_id?: string | null;
          reason_for_visit?: string | null;
          report_reviewed_at?: string | null;
          signed_at?: string | null;
          started_at?: string;
          status?: Database["public"]["Enums"]["encounter_status"];
          updated_at?: string;
        };
        Update: {
          amendment_reason?: string | null;
          amends_id?: string | null;
          appointment_id?: string | null;
          assessment?: string | null;
          created_at?: string;
          doctor_id?: string;
          examination?: string | null;
          follow_up?: string | null;
          history?: string | null;
          hospital_id?: string;
          id?: string;
          patient_id?: string;
          patient_summary?: string | null;
          plan?: string | null;
          pre_consultation_id?: string | null;
          reason_for_visit?: string | null;
          report_reviewed_at?: string | null;
          signed_at?: string | null;
          started_at?: string;
          status?: Database["public"]["Enums"]["encounter_status"];
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "encounters_amends_id_fkey";
            columns: ["amends_id"];
            isOneToOne: false;
            referencedRelation: "encounters";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "encounters_appointment_id_fkey";
            columns: ["appointment_id"];
            isOneToOne: false;
            referencedRelation: "appointments";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "encounters_doctor_id_fkey";
            columns: ["doctor_id"];
            isOneToOne: false;
            referencedRelation: "clinician_directory";
            referencedColumns: ["user_id"];
          },
          {
            foreignKeyName: "encounters_doctor_id_fkey";
            columns: ["doctor_id"];
            isOneToOne: false;
            referencedRelation: "doctor_profiles";
            referencedColumns: ["user_id"];
          },
          {
            foreignKeyName: "encounters_hospital_id_fkey";
            columns: ["hospital_id"];
            isOneToOne: false;
            referencedRelation: "hospitals";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "encounters_patient_id_fkey";
            columns: ["patient_id"];
            isOneToOne: false;
            referencedRelation: "patient_profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "encounters_pre_consultation_id_fkey";
            columns: ["pre_consultation_id"];
            isOneToOne: false;
            referencedRelation: "pre_consultations";
            referencedColumns: ["id"];
          },
        ];
      };
      fhir_access_days: {
        Row: {
          client_id: string;
          day: string;
          first_at: string;
          hospital_id: string;
          last_at: string;
          patient_id: string;
          requests: number;
        };
        ComputedFields: never;
        Insert: {
          client_id: string;
          day: string;
          first_at?: string;
          hospital_id: string;
          last_at?: string;
          patient_id: string;
          requests?: number;
        };
        Update: {
          client_id?: string;
          day?: string;
          first_at?: string;
          hospital_id?: string;
          last_at?: string;
          patient_id?: string;
          requests?: number;
        };
        Relationships: [
          {
            foreignKeyName: "fhir_access_days_client_id_fkey";
            columns: ["client_id"];
            isOneToOne: false;
            referencedRelation: "fhir_clients";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fhir_access_days_hospital_id_fkey";
            columns: ["hospital_id"];
            isOneToOne: false;
            referencedRelation: "hospitals";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fhir_access_days_patient_id_fkey";
            columns: ["patient_id"];
            isOneToOne: false;
            referencedRelation: "patient_profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      fhir_clients: {
        Row: {
          approved_at: string | null;
          approved_by: string | null;
          created_at: string;
          hospital_id: string;
          id: string;
          jwks: NonNullable<Json>;
          name: string;
          registered_by: string;
          resource_types: string[];
          revoke_reason: string | null;
          revoked_at: string | null;
          revoked_by: string | null;
          status: Database["public"]["Enums"]["fhir_client_status"];
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          approved_at?: string | null;
          approved_by?: string | null;
          created_at?: string;
          hospital_id: string;
          id?: string;
          jwks: NonNullable<Json>;
          name: string;
          registered_by: string;
          resource_types?: string[];
          revoke_reason?: string | null;
          revoked_at?: string | null;
          revoked_by?: string | null;
          status?: Database["public"]["Enums"]["fhir_client_status"];
          updated_at?: string;
        };
        Update: {
          approved_at?: string | null;
          approved_by?: string | null;
          created_at?: string;
          hospital_id?: string;
          id?: string;
          jwks?: NonNullable<Json>;
          name?: string;
          registered_by?: string;
          resource_types?: string[];
          revoke_reason?: string | null;
          revoked_at?: string | null;
          revoked_by?: string | null;
          status?: Database["public"]["Enums"]["fhir_client_status"];
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fhir_clients_approved_by_fkey";
            columns: ["approved_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fhir_clients_hospital_id_fkey";
            columns: ["hospital_id"];
            isOneToOne: false;
            referencedRelation: "hospitals";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fhir_clients_registered_by_fkey";
            columns: ["registered_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fhir_clients_revoked_by_fkey";
            columns: ["revoked_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      hospital_memberships: {
        Row: {
          created_at: string;
          department_id: string | null;
          hospital_id: string;
          id: string;
          invited_by: string | null;
          role: Database["public"]["Enums"]["membership_role"];
          status: Database["public"]["Enums"]["membership_status"];
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          department_id?: string | null;
          hospital_id: string;
          id?: string;
          invited_by?: string | null;
          role: Database["public"]["Enums"]["membership_role"];
          status?: Database["public"]["Enums"]["membership_status"];
          updated_at?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          department_id?: string | null;
          hospital_id?: string;
          id?: string;
          invited_by?: string | null;
          role?: Database["public"]["Enums"]["membership_role"];
          status?: Database["public"]["Enums"]["membership_status"];
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "hospital_memberships_department_id_fkey";
            columns: ["department_id"];
            isOneToOne: false;
            referencedRelation: "departments";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "hospital_memberships_hospital_id_fkey";
            columns: ["hospital_id"];
            isOneToOne: false;
            referencedRelation: "hospitals";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "hospital_memberships_invited_by_fkey";
            columns: ["invited_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "hospital_memberships_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      hospital_patient_registrations: {
        Row: {
          hospital_id: string;
          hospital_mrn: string | null;
          id: string;
          patient_id: string;
          registered_at: string;
          registered_by: string;
        };
        ComputedFields: never;
        Insert: {
          hospital_id: string;
          hospital_mrn?: string | null;
          id?: string;
          patient_id: string;
          registered_at?: string;
          registered_by: string;
        };
        Update: {
          hospital_id?: string;
          hospital_mrn?: string | null;
          id?: string;
          patient_id?: string;
          registered_at?: string;
          registered_by?: string;
        };
        Relationships: [
          {
            foreignKeyName: "hospital_patient_registrations_hospital_id_fkey";
            columns: ["hospital_id"];
            isOneToOne: false;
            referencedRelation: "hospitals";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "hospital_patient_registrations_patient_id_fkey";
            columns: ["patient_id"];
            isOneToOne: false;
            referencedRelation: "patient_profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "hospital_patient_registrations_registered_by_fkey";
            columns: ["registered_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      hospitals: {
        Row: {
          access_session_minutes: number;
          created_at: string;
          emergency_session_minutes: number;
          id: string;
          jurisdiction_code: string;
          name: string;
          slug: string;
          status: Database["public"]["Enums"]["hospital_status"];
          updated_at: string;
          verified_at: string | null;
          verified_by: string | null;
        };
        ComputedFields: never;
        Insert: {
          access_session_minutes?: number;
          created_at?: string;
          emergency_session_minutes?: number;
          id?: string;
          jurisdiction_code: string;
          name: string;
          slug: string;
          status?: Database["public"]["Enums"]["hospital_status"];
          updated_at?: string;
          verified_at?: string | null;
          verified_by?: string | null;
        };
        Update: {
          access_session_minutes?: number;
          created_at?: string;
          emergency_session_minutes?: number;
          id?: string;
          jurisdiction_code?: string;
          name?: string;
          slug?: string;
          status?: Database["public"]["Enums"]["hospital_status"];
          updated_at?: string;
          verified_at?: string | null;
          verified_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "hospitals_jurisdiction_code_fkey";
            columns: ["jurisdiction_code"];
            isOneToOne: false;
            referencedRelation: "jurisdictions";
            referencedColumns: ["code"];
          },
          {
            foreignKeyName: "hospitals_verified_by_fkey";
            columns: ["verified_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      investigation_results: {
        Row: {
          correction_reason: string | null;
          created_at: string;
          hospital_id: string;
          id: string;
          interpretation: Database["public"]["Enums"]["result_interpretation"];
          investigation_id: string;
          patient_id: string;
          recorded_by: string;
          result_text: string;
          resulted_on: string;
          supersedes_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          correction_reason?: string | null;
          created_at?: string;
          hospital_id: string;
          id?: string;
          interpretation: Database["public"]["Enums"]["result_interpretation"];
          investigation_id: string;
          patient_id: string;
          recorded_by: string;
          result_text: string;
          resulted_on: string;
          supersedes_id?: string | null;
        };
        Update: {
          correction_reason?: string | null;
          created_at?: string;
          hospital_id?: string;
          id?: string;
          interpretation?: Database["public"]["Enums"]["result_interpretation"];
          investigation_id?: string;
          patient_id?: string;
          recorded_by?: string;
          result_text?: string;
          resulted_on?: string;
          supersedes_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "investigation_results_hospital_id_fkey";
            columns: ["hospital_id"];
            isOneToOne: false;
            referencedRelation: "hospitals";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "investigation_results_investigation_id_fkey";
            columns: ["investigation_id"];
            isOneToOne: false;
            referencedRelation: "investigations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "investigation_results_patient_id_fkey";
            columns: ["patient_id"];
            isOneToOne: false;
            referencedRelation: "patient_profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "investigation_results_recorded_by_fkey";
            columns: ["recorded_by"];
            isOneToOne: false;
            referencedRelation: "clinician_directory";
            referencedColumns: ["user_id"];
          },
          {
            foreignKeyName: "investigation_results_recorded_by_fkey";
            columns: ["recorded_by"];
            isOneToOne: false;
            referencedRelation: "doctor_profiles";
            referencedColumns: ["user_id"];
          },
          {
            foreignKeyName: "investigation_results_supersedes_id_fkey";
            columns: ["supersedes_id"];
            isOneToOne: true;
            referencedRelation: "investigation_results";
            referencedColumns: ["id"];
          },
        ];
      };
      investigations: {
        Row: {
          clinical_notes: string | null;
          created_at: string;
          encounter_id: string;
          hospital_id: string;
          id: string;
          kind: Database["public"]["Enums"]["investigation_kind"];
          name: string;
          ordered_by: string;
          patient_id: string;
        };
        ComputedFields: never;
        Insert: {
          clinical_notes?: string | null;
          created_at?: string;
          encounter_id: string;
          hospital_id: string;
          id?: string;
          kind: Database["public"]["Enums"]["investigation_kind"];
          name: string;
          ordered_by: string;
          patient_id: string;
        };
        Update: {
          clinical_notes?: string | null;
          created_at?: string;
          encounter_id?: string;
          hospital_id?: string;
          id?: string;
          kind?: Database["public"]["Enums"]["investigation_kind"];
          name?: string;
          ordered_by?: string;
          patient_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "investigations_encounter_id_fkey";
            columns: ["encounter_id"];
            isOneToOne: false;
            referencedRelation: "encounters";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "investigations_hospital_id_fkey";
            columns: ["hospital_id"];
            isOneToOne: false;
            referencedRelation: "hospitals";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "investigations_ordered_by_fkey";
            columns: ["ordered_by"];
            isOneToOne: false;
            referencedRelation: "clinician_directory";
            referencedColumns: ["user_id"];
          },
          {
            foreignKeyName: "investigations_ordered_by_fkey";
            columns: ["ordered_by"];
            isOneToOne: false;
            referencedRelation: "doctor_profiles";
            referencedColumns: ["user_id"];
          },
          {
            foreignKeyName: "investigations_patient_id_fkey";
            columns: ["patient_id"];
            isOneToOne: false;
            referencedRelation: "patient_profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      jurisdictions: {
        Row: {
          active: boolean;
          alert_emergency_hospital_24h: number;
          alert_emergency_patient_24h: number;
          alert_failed_lookups_24h: number;
          alert_fhir_patients_1h: number;
          alert_sign_in_failures_15m: number;
          code: string;
          created_at: string;
          data_protection_authority: string | null;
          data_request_days: number;
          default_locale: string;
          licensing_body: string | null;
          name: string;
          patient_idle_minutes: number;
          sms_quiet_end: number;
          sms_quiet_start: number;
          staff_idle_minutes: number;
          supported_locales: string[];
          timezone: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          active?: boolean;
          alert_emergency_hospital_24h?: number;
          alert_emergency_patient_24h?: number;
          alert_failed_lookups_24h?: number;
          alert_fhir_patients_1h?: number;
          alert_sign_in_failures_15m?: number;
          code: string;
          created_at?: string;
          data_protection_authority?: string | null;
          data_request_days?: number;
          default_locale: string;
          licensing_body?: string | null;
          name: string;
          patient_idle_minutes?: number;
          sms_quiet_end?: number;
          sms_quiet_start?: number;
          staff_idle_minutes?: number;
          supported_locales: string[];
          timezone: string;
          updated_at?: string;
        };
        Update: {
          active?: boolean;
          alert_emergency_hospital_24h?: number;
          alert_emergency_patient_24h?: number;
          alert_failed_lookups_24h?: number;
          alert_fhir_patients_1h?: number;
          alert_sign_in_failures_15m?: number;
          code?: string;
          created_at?: string;
          data_protection_authority?: string | null;
          data_request_days?: number;
          default_locale?: string;
          licensing_body?: string | null;
          name?: string;
          patient_idle_minutes?: number;
          sms_quiet_end?: number;
          sms_quiet_start?: number;
          staff_idle_minutes?: number;
          supported_locales?: string[];
          timezone?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      licence_reviews: {
        Row: {
          decision: Database["public"]["Enums"]["licence_review_decision"];
          evidence_reference: string | null;
          hospital_id: string | null;
          id: string;
          licence_id: string;
          method: Database["public"]["Enums"]["licence_verification_method"] | null;
          reason: string | null;
          reviewed_at: string;
          reviewer_id: string;
        };
        ComputedFields: never;
        Insert: {
          decision: Database["public"]["Enums"]["licence_review_decision"];
          evidence_reference?: string | null;
          hospital_id?: string | null;
          id?: string;
          licence_id: string;
          method?: Database["public"]["Enums"]["licence_verification_method"] | null;
          reason?: string | null;
          reviewed_at?: string;
          reviewer_id: string;
        };
        Update: {
          decision?: Database["public"]["Enums"]["licence_review_decision"];
          evidence_reference?: string | null;
          hospital_id?: string | null;
          id?: string;
          licence_id?: string;
          method?: Database["public"]["Enums"]["licence_verification_method"] | null;
          reason?: string | null;
          reviewed_at?: string;
          reviewer_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "licence_reviews_hospital_id_fkey";
            columns: ["hospital_id"];
            isOneToOne: false;
            referencedRelation: "hospitals";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "licence_reviews_licence_id_fkey";
            columns: ["licence_id"];
            isOneToOne: false;
            referencedRelation: "doctor_licence_overview";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "licence_reviews_licence_id_fkey";
            columns: ["licence_id"];
            isOneToOne: false;
            referencedRelation: "doctor_licences";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "licence_reviews_reviewer_id_fkey";
            columns: ["reviewer_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      licence_verifiers: {
        Row: {
          granted_at: string;
          granted_by: string | null;
          id: string;
          jurisdiction_code: string;
          revoked_at: string | null;
          revoked_by: string | null;
          revoked_reason: string | null;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          granted_at?: string;
          granted_by?: string | null;
          id?: string;
          jurisdiction_code: string;
          revoked_at?: string | null;
          revoked_by?: string | null;
          revoked_reason?: string | null;
          user_id: string;
        };
        Update: {
          granted_at?: string;
          granted_by?: string | null;
          id?: string;
          jurisdiction_code?: string;
          revoked_at?: string | null;
          revoked_by?: string | null;
          revoked_reason?: string | null;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "licence_verifiers_granted_by_fkey";
            columns: ["granted_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "licence_verifiers_jurisdiction_code_fkey";
            columns: ["jurisdiction_code"];
            isOneToOne: false;
            referencedRelation: "jurisdictions";
            referencedColumns: ["code"];
          },
          {
            foreignKeyName: "licence_verifiers_revoked_by_fkey";
            columns: ["revoked_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "licence_verifiers_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      licensing_authorities: {
        Row: {
          abbreviation: string | null;
          active: boolean;
          created_at: string;
          id: string;
          jurisdiction_code: string;
          name: string;
          profession: string;
          registry_url: string | null;
        };
        ComputedFields: never;
        Insert: {
          abbreviation?: string | null;
          active?: boolean;
          created_at?: string;
          id?: string;
          jurisdiction_code: string;
          name: string;
          profession?: string;
          registry_url?: string | null;
        };
        Update: {
          abbreviation?: string | null;
          active?: boolean;
          created_at?: string;
          id?: string;
          jurisdiction_code?: string;
          name?: string;
          profession?: string;
          registry_url?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "licensing_authorities_jurisdiction_code_fkey";
            columns: ["jurisdiction_code"];
            isOneToOne: false;
            referencedRelation: "jurisdictions";
            referencedColumns: ["code"];
          },
        ];
      };
      medication_changes: {
        Row: {
          changed_by: string;
          created_at: string;
          hospital_id: string | null;
          id: string;
          kind: Database["public"]["Enums"]["record_change_kind"];
          medication_id: string;
          patient_id: string;
          reason: string;
        };
        ComputedFields: never;
        Insert: {
          changed_by: string;
          created_at?: string;
          hospital_id?: string | null;
          id?: string;
          kind: Database["public"]["Enums"]["record_change_kind"];
          medication_id: string;
          patient_id: string;
          reason: string;
        };
        Update: {
          changed_by?: string;
          created_at?: string;
          hospital_id?: string | null;
          id?: string;
          kind?: Database["public"]["Enums"]["record_change_kind"];
          medication_id?: string;
          patient_id?: string;
          reason?: string;
        };
        Relationships: [
          {
            foreignKeyName: "medication_changes_changed_by_fkey";
            columns: ["changed_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "medication_changes_hospital_id_fkey";
            columns: ["hospital_id"];
            isOneToOne: false;
            referencedRelation: "hospitals";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "medication_changes_medication_id_fkey";
            columns: ["medication_id"];
            isOneToOne: true;
            referencedRelation: "medications";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "medication_changes_patient_id_fkey";
            columns: ["patient_id"];
            isOneToOne: false;
            referencedRelation: "patient_profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      medications: {
        Row: {
          created_at: string;
          duration: string | null;
          encounter_id: string | null;
          frequency: string | null;
          hospital_id: string | null;
          id: string;
          instructions: string | null;
          medicine: string;
          patient_id: string;
          prescription_id: string | null;
          recorded_by: string;
          route: string | null;
          source: Database["public"]["Enums"]["medication_source"];
          started_on: string | null;
          strength: string | null;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          duration?: string | null;
          encounter_id?: string | null;
          frequency?: string | null;
          hospital_id?: string | null;
          id?: string;
          instructions?: string | null;
          medicine: string;
          patient_id: string;
          prescription_id?: string | null;
          recorded_by: string;
          route?: string | null;
          source: Database["public"]["Enums"]["medication_source"];
          started_on?: string | null;
          strength?: string | null;
        };
        Update: {
          created_at?: string;
          duration?: string | null;
          encounter_id?: string | null;
          frequency?: string | null;
          hospital_id?: string | null;
          id?: string;
          instructions?: string | null;
          medicine?: string;
          patient_id?: string;
          prescription_id?: string | null;
          recorded_by?: string;
          route?: string | null;
          source?: Database["public"]["Enums"]["medication_source"];
          started_on?: string | null;
          strength?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "medications_encounter_id_fkey";
            columns: ["encounter_id"];
            isOneToOne: false;
            referencedRelation: "encounters";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "medications_hospital_id_fkey";
            columns: ["hospital_id"];
            isOneToOne: false;
            referencedRelation: "hospitals";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "medications_patient_id_fkey";
            columns: ["patient_id"];
            isOneToOne: false;
            referencedRelation: "patient_profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "medications_prescription_id_fkey";
            columns: ["prescription_id"];
            isOneToOne: true;
            referencedRelation: "prescriptions";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "medications_recorded_by_fkey";
            columns: ["recorded_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      messages: {
        Row: {
          body: string;
          conversation_id: string;
          created_at: string;
          hospital_id: string;
          id: string;
          patient_id: string;
          red_flag_code: string | null;
          sender: Database["public"]["Enums"]["message_sender"];
          sender_id: string;
          sender_name: string;
        };
        ComputedFields: never;
        Insert: {
          body: string;
          conversation_id: string;
          created_at?: string;
          hospital_id: string;
          id?: string;
          patient_id: string;
          red_flag_code?: string | null;
          sender: Database["public"]["Enums"]["message_sender"];
          sender_id: string;
          sender_name: string;
        };
        Update: {
          body?: string;
          conversation_id?: string;
          created_at?: string;
          hospital_id?: string;
          id?: string;
          patient_id?: string;
          red_flag_code?: string | null;
          sender?: Database["public"]["Enums"]["message_sender"];
          sender_id?: string;
          sender_name?: string;
        };
        Relationships: [
          {
            foreignKeyName: "messages_conversation_id_fkey";
            columns: ["conversation_id"];
            isOneToOne: false;
            referencedRelation: "conversations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "messages_hospital_id_fkey";
            columns: ["hospital_id"];
            isOneToOne: false;
            referencedRelation: "hospitals";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "messages_patient_id_fkey";
            columns: ["patient_id"];
            isOneToOne: false;
            referencedRelation: "patient_profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "messages_sender_id_fkey";
            columns: ["sender_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      notification_deliveries: {
        Row: {
          attempts: number;
          category: Database["public"]["Enums"]["notification_category"];
          channel: Database["public"]["Enums"]["notification_channel"];
          claimed_at: string | null;
          created_at: string;
          id: string;
          item_count: number;
          last_error: string | null;
          not_before: string;
          notification_id: string | null;
          sent_at: string | null;
          status: Database["public"]["Enums"]["delivery_status"];
          template: string;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          attempts?: number;
          category: Database["public"]["Enums"]["notification_category"];
          channel: Database["public"]["Enums"]["notification_channel"];
          claimed_at?: string | null;
          created_at?: string;
          id?: string;
          item_count?: number;
          last_error?: string | null;
          not_before?: string;
          notification_id?: string | null;
          sent_at?: string | null;
          status?: Database["public"]["Enums"]["delivery_status"];
          template: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          attempts?: number;
          category?: Database["public"]["Enums"]["notification_category"];
          channel?: Database["public"]["Enums"]["notification_channel"];
          claimed_at?: string | null;
          created_at?: string;
          id?: string;
          item_count?: number;
          last_error?: string | null;
          not_before?: string;
          notification_id?: string | null;
          sent_at?: string | null;
          status?: Database["public"]["Enums"]["delivery_status"];
          template?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "notification_deliveries_notification_id_fkey";
            columns: ["notification_id"];
            isOneToOne: false;
            referencedRelation: "notifications";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "notification_deliveries_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      notification_preferences: {
        Row: {
          category: Database["public"]["Enums"]["notification_category"];
          channel: Database["public"]["Enums"]["notification_channel"];
          enabled: boolean;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          category: Database["public"]["Enums"]["notification_category"];
          channel: Database["public"]["Enums"]["notification_channel"];
          enabled: boolean;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          category?: Database["public"]["Enums"]["notification_category"];
          channel?: Database["public"]["Enums"]["notification_channel"];
          enabled?: boolean;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "notification_preferences_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      notifications: {
        Row: {
          created_at: string;
          id: string;
          payload: NonNullable<Json>;
          read_at: string | null;
          type: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          id?: string;
          payload?: NonNullable<Json>;
          read_at?: string | null;
          type: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          payload?: NonNullable<Json>;
          read_at?: string | null;
          type?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "notifications_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      patient_link_attempts: {
        Row: {
          attempted_at: string;
          id: number;
          succeeded: boolean;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          attempted_at?: string;
          id?: never;
          succeeded: boolean;
          user_id: string;
        };
        Update: {
          attempted_at?: string;
          id?: never;
          succeeded?: boolean;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "patient_link_attempts_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      patient_link_codes: {
        Row: {
          code_hash: string;
          expires_at: string;
          hospital_id: string;
          id: string;
          issued_at: string;
          issued_by: string;
          patient_id: string;
          revoked_at: string | null;
          used_at: string | null;
          used_by: string | null;
        };
        ComputedFields: never;
        Insert: {
          code_hash: string;
          expires_at?: string;
          hospital_id: string;
          id?: string;
          issued_at?: string;
          issued_by: string;
          patient_id: string;
          revoked_at?: string | null;
          used_at?: string | null;
          used_by?: string | null;
        };
        Update: {
          code_hash?: string;
          expires_at?: string;
          hospital_id?: string;
          id?: string;
          issued_at?: string;
          issued_by?: string;
          patient_id?: string;
          revoked_at?: string | null;
          used_at?: string | null;
          used_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "patient_link_codes_hospital_id_fkey";
            columns: ["hospital_id"];
            isOneToOne: false;
            referencedRelation: "hospitals";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "patient_link_codes_issued_by_fkey";
            columns: ["issued_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "patient_link_codes_patient_id_fkey";
            columns: ["patient_id"];
            isOneToOne: false;
            referencedRelation: "patient_profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "patient_link_codes_used_by_fkey";
            columns: ["used_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      patient_lookup_attempts: {
        Row: {
          attempted_at: string;
          hospital_id: string;
          id: number;
          succeeded: boolean;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          attempted_at?: string;
          hospital_id: string;
          id?: never;
          succeeded: boolean;
          user_id: string;
        };
        Update: {
          attempted_at?: string;
          hospital_id?: string;
          id?: never;
          succeeded?: boolean;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "patient_lookup_attempts_hospital_id_fkey";
            columns: ["hospital_id"];
            isOneToOne: false;
            referencedRelation: "hospitals";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "patient_lookup_attempts_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      patient_profiles: {
        Row: {
          created_at: string;
          created_by: string | null;
          date_of_birth: string | null;
          emergency_contact_name: string | null;
          emergency_contact_phone: string | null;
          emergency_contact_relationship: string | null;
          full_name: string;
          id: string;
          jurisdiction_code: string;
          national_id_hash: string | null;
          phone: string | null;
          record_number: string;
          sex_at_birth: Database["public"]["Enums"]["sex_at_birth"] | null;
          updated_at: string;
          user_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          created_by?: string | null;
          date_of_birth?: string | null;
          emergency_contact_name?: string | null;
          emergency_contact_phone?: string | null;
          emergency_contact_relationship?: string | null;
          full_name: string;
          id?: string;
          jurisdiction_code?: string;
          national_id_hash?: string | null;
          phone?: string | null;
          record_number?: string;
          sex_at_birth?: Database["public"]["Enums"]["sex_at_birth"] | null;
          updated_at?: string;
          user_id?: string | null;
        };
        Update: {
          created_at?: string;
          created_by?: string | null;
          date_of_birth?: string | null;
          emergency_contact_name?: string | null;
          emergency_contact_phone?: string | null;
          emergency_contact_relationship?: string | null;
          full_name?: string;
          id?: string;
          jurisdiction_code?: string;
          national_id_hash?: string | null;
          phone?: string | null;
          record_number?: string;
          sex_at_birth?: Database["public"]["Enums"]["sex_at_birth"] | null;
          updated_at?: string;
          user_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "patient_profiles_created_by_fkey";
            columns: ["created_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "patient_profiles_jurisdiction_code_fkey";
            columns: ["jurisdiction_code"];
            isOneToOne: false;
            referencedRelation: "jurisdictions";
            referencedColumns: ["code"];
          },
          {
            foreignKeyName: "patient_profiles_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: true;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      policy_acceptances: {
        Row: {
          action: Database["public"]["Enums"]["policy_action"];
          created_at: string;
          id: string;
          policy_id: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          action: Database["public"]["Enums"]["policy_action"];
          created_at?: string;
          id?: string;
          policy_id: string;
          user_id: string;
        };
        Update: {
          action?: Database["public"]["Enums"]["policy_action"];
          created_at?: string;
          id?: string;
          policy_id?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "policy_acceptances_policy_id_fkey";
            columns: ["policy_id"];
            isOneToOne: false;
            referencedRelation: "consent_policies";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "policy_acceptances_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      pre_consultation_messages: {
        Row: {
          content: string;
          content_en: string | null;
          created_at: string;
          guard_result: string | null;
          id: number;
          pre_consultation_id: string;
          role: Database["public"]["Enums"]["pre_consultation_role"];
        };
        ComputedFields: never;
        Insert: {
          content: string;
          content_en?: string | null;
          created_at?: string;
          guard_result?: string | null;
          id?: never;
          pre_consultation_id: string;
          role: Database["public"]["Enums"]["pre_consultation_role"];
        };
        Update: {
          content?: string;
          content_en?: string | null;
          created_at?: string;
          guard_result?: string | null;
          id?: never;
          pre_consultation_id?: string;
          role?: Database["public"]["Enums"]["pre_consultation_role"];
        };
        Relationships: [
          {
            foreignKeyName: "pre_consultation_messages_pre_consultation_id_fkey";
            columns: ["pre_consultation_id"];
            isOneToOne: false;
            referencedRelation: "pre_consultations";
            referencedColumns: ["id"];
          },
        ];
      };
      pre_consultation_reports: {
        Row: {
          author: Database["public"]["Enums"]["report_author"];
          content: NonNullable<Json>;
          created_at: string;
          created_by: string | null;
          id: string;
          model: string | null;
          pre_consultation_id: string;
          version: number;
        };
        ComputedFields: never;
        Insert: {
          author: Database["public"]["Enums"]["report_author"];
          content: NonNullable<Json>;
          created_at?: string;
          created_by?: string | null;
          id?: string;
          model?: string | null;
          pre_consultation_id: string;
          version: number;
        };
        Update: {
          author?: Database["public"]["Enums"]["report_author"];
          content?: NonNullable<Json>;
          created_at?: string;
          created_by?: string | null;
          id?: string;
          model?: string | null;
          pre_consultation_id?: string;
          version?: number;
        };
        Relationships: [
          {
            foreignKeyName: "pre_consultation_reports_created_by_fkey";
            columns: ["created_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "pre_consultation_reports_pre_consultation_id_fkey";
            columns: ["pre_consultation_id"];
            isOneToOne: false;
            referencedRelation: "pre_consultations";
            referencedColumns: ["id"];
          },
        ];
      };
      pre_consultations: {
        Row: {
          appointment_id: string;
          consent_id: string | null;
          created_by: string;
          hospital_id: string;
          id: string;
          intake_state: NonNullable<Json>;
          locale: string;
          model: string | null;
          patient_id: string;
          patient_turns: number;
          prompt_version: string | null;
          report_generations: number;
          shared_at: string | null;
          shared_report_id: string | null;
          started_at: string;
          status: Database["public"]["Enums"]["pre_consultation_status"];
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          appointment_id: string;
          consent_id?: string | null;
          created_by: string;
          hospital_id: string;
          id?: string;
          intake_state?: NonNullable<Json>;
          locale?: string;
          model?: string | null;
          patient_id: string;
          patient_turns?: number;
          prompt_version?: string | null;
          report_generations?: number;
          shared_at?: string | null;
          shared_report_id?: string | null;
          started_at?: string;
          status?: Database["public"]["Enums"]["pre_consultation_status"];
          updated_at?: string;
        };
        Update: {
          appointment_id?: string;
          consent_id?: string | null;
          created_by?: string;
          hospital_id?: string;
          id?: string;
          intake_state?: NonNullable<Json>;
          locale?: string;
          model?: string | null;
          patient_id?: string;
          patient_turns?: number;
          prompt_version?: string | null;
          report_generations?: number;
          shared_at?: string | null;
          shared_report_id?: string | null;
          started_at?: string;
          status?: Database["public"]["Enums"]["pre_consultation_status"];
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "pre_consultations_appointment_id_fkey";
            columns: ["appointment_id"];
            isOneToOne: false;
            referencedRelation: "appointments";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "pre_consultations_consent_id_fkey";
            columns: ["consent_id"];
            isOneToOne: false;
            referencedRelation: "sharing_consents";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "pre_consultations_created_by_fkey";
            columns: ["created_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "pre_consultations_hospital_id_fkey";
            columns: ["hospital_id"];
            isOneToOne: false;
            referencedRelation: "hospitals";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "pre_consultations_patient_id_fkey";
            columns: ["patient_id"];
            isOneToOne: false;
            referencedRelation: "patient_profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "pre_consultations_shared_report_fk";
            columns: ["shared_report_id"];
            isOneToOne: false;
            referencedRelation: "pre_consultation_reports";
            referencedColumns: ["id"];
          },
        ];
      };
      prescriptions: {
        Row: {
          allergy_acknowledged: boolean;
          allergy_matches: string[];
          created_at: string;
          created_by: string;
          duration: string | null;
          encounter_id: string;
          frequency: string;
          hospital_id: string;
          id: string;
          instructions: string | null;
          medicine: string;
          origin_id: string | null;
          patient_id: string;
          quantity: string | null;
          route: string;
          strength: string | null;
        };
        ComputedFields: never;
        Insert: {
          allergy_acknowledged?: boolean;
          allergy_matches?: string[];
          created_at?: string;
          created_by: string;
          duration?: string | null;
          encounter_id: string;
          frequency: string;
          hospital_id: string;
          id?: string;
          instructions?: string | null;
          medicine: string;
          origin_id?: string | null;
          patient_id: string;
          quantity?: string | null;
          route: string;
          strength?: string | null;
        };
        Update: {
          allergy_acknowledged?: boolean;
          allergy_matches?: string[];
          created_at?: string;
          created_by?: string;
          duration?: string | null;
          encounter_id?: string;
          frequency?: string;
          hospital_id?: string;
          id?: string;
          instructions?: string | null;
          medicine?: string;
          origin_id?: string | null;
          patient_id?: string;
          quantity?: string | null;
          route?: string;
          strength?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "prescriptions_created_by_fkey";
            columns: ["created_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "prescriptions_encounter_id_fkey";
            columns: ["encounter_id"];
            isOneToOne: false;
            referencedRelation: "encounters";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "prescriptions_hospital_id_fkey";
            columns: ["hospital_id"];
            isOneToOne: false;
            referencedRelation: "hospitals";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "prescriptions_origin_id_fkey";
            columns: ["origin_id"];
            isOneToOne: false;
            referencedRelation: "prescriptions";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "prescriptions_patient_id_fkey";
            columns: ["patient_id"];
            isOneToOne: false;
            referencedRelation: "patient_profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      profiles: {
        Row: {
          created_at: string;
          full_name: string;
          id: string;
          is_platform_admin: boolean;
          jurisdiction_code: string;
          phone: string | null;
          preferred_locale: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          full_name?: string;
          id: string;
          is_platform_admin?: boolean;
          jurisdiction_code?: string;
          phone?: string | null;
          preferred_locale?: string;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          full_name?: string;
          id?: string;
          is_platform_admin?: boolean;
          jurisdiction_code?: string;
          phone?: string | null;
          preferred_locale?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "profiles_jurisdiction_code_fkey";
            columns: ["jurisdiction_code"];
            isOneToOne: false;
            referencedRelation: "jurisdictions";
            referencedColumns: ["code"];
          },
        ];
      };
      record_access_sessions: {
        Row: {
          accessor_id: string;
          basis: Database["public"]["Enums"]["access_basis"];
          closed_at: string | null;
          closed_reason: string | null;
          consent_id: string | null;
          expires_at: string;
          hospital_id: string;
          id: string;
          justification: string | null;
          opened_at: string;
          patient_id: string;
          reason: string | null;
        };
        ComputedFields: never;
        Insert: {
          accessor_id: string;
          basis: Database["public"]["Enums"]["access_basis"];
          closed_at?: string | null;
          closed_reason?: string | null;
          consent_id?: string | null;
          expires_at: string;
          hospital_id: string;
          id?: string;
          justification?: string | null;
          opened_at?: string;
          patient_id: string;
          reason?: string | null;
        };
        Update: {
          accessor_id?: string;
          basis?: Database["public"]["Enums"]["access_basis"];
          closed_at?: string | null;
          closed_reason?: string | null;
          consent_id?: string | null;
          expires_at?: string;
          hospital_id?: string;
          id?: string;
          justification?: string | null;
          opened_at?: string;
          patient_id?: string;
          reason?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "record_access_sessions_accessor_id_fkey";
            columns: ["accessor_id"];
            isOneToOne: false;
            referencedRelation: "clinician_directory";
            referencedColumns: ["user_id"];
          },
          {
            foreignKeyName: "record_access_sessions_accessor_id_fkey";
            columns: ["accessor_id"];
            isOneToOne: false;
            referencedRelation: "doctor_profiles";
            referencedColumns: ["user_id"];
          },
          {
            foreignKeyName: "record_access_sessions_consent_id_fkey";
            columns: ["consent_id"];
            isOneToOne: false;
            referencedRelation: "sharing_consents";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "record_access_sessions_hospital_id_fkey";
            columns: ["hospital_id"];
            isOneToOne: false;
            referencedRelation: "hospitals";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "record_access_sessions_patient_id_fkey";
            columns: ["patient_id"];
            isOneToOne: false;
            referencedRelation: "patient_profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      reported_allergies: {
        Row: {
          created_at: string;
          id: string;
          patient_id: string;
          patient_quote: string;
          pre_consultation_id: string;
          reaction: string | null;
          report_id: string;
          substance: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          id?: string;
          patient_id: string;
          patient_quote: string;
          pre_consultation_id: string;
          reaction?: string | null;
          report_id: string;
          substance: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          patient_id?: string;
          patient_quote?: string;
          pre_consultation_id?: string;
          reaction?: string | null;
          report_id?: string;
          substance?: string;
        };
        Relationships: [
          {
            foreignKeyName: "reported_allergies_patient_id_fkey";
            columns: ["patient_id"];
            isOneToOne: false;
            referencedRelation: "patient_profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "reported_allergies_pre_consultation_id_fkey";
            columns: ["pre_consultation_id"];
            isOneToOne: false;
            referencedRelation: "pre_consultations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "reported_allergies_report_id_fkey";
            columns: ["report_id"];
            isOneToOne: false;
            referencedRelation: "pre_consultation_reports";
            referencedColumns: ["id"];
          },
        ];
      };
      reported_conditions: {
        Row: {
          created_at: string;
          id: string;
          name: string;
          patient_id: string;
          patient_quote: string;
          pre_consultation_id: string;
          report_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          id?: string;
          name: string;
          patient_id: string;
          patient_quote: string;
          pre_consultation_id: string;
          report_id: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          name?: string;
          patient_id?: string;
          patient_quote?: string;
          pre_consultation_id?: string;
          report_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "reported_conditions_patient_id_fkey";
            columns: ["patient_id"];
            isOneToOne: false;
            referencedRelation: "patient_profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "reported_conditions_pre_consultation_id_fkey";
            columns: ["pre_consultation_id"];
            isOneToOne: false;
            referencedRelation: "pre_consultations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "reported_conditions_report_id_fkey";
            columns: ["report_id"];
            isOneToOne: false;
            referencedRelation: "pre_consultation_reports";
            referencedColumns: ["id"];
          },
        ];
      };
      reported_medications: {
        Row: {
          created_at: string;
          how_taken: string | null;
          id: string;
          name: string;
          patient_id: string;
          patient_quote: string;
          pre_consultation_id: string;
          report_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          how_taken?: string | null;
          id?: string;
          name: string;
          patient_id: string;
          patient_quote: string;
          pre_consultation_id: string;
          report_id: string;
        };
        Update: {
          created_at?: string;
          how_taken?: string | null;
          id?: string;
          name?: string;
          patient_id?: string;
          patient_quote?: string;
          pre_consultation_id?: string;
          report_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "reported_medications_patient_id_fkey";
            columns: ["patient_id"];
            isOneToOne: false;
            referencedRelation: "patient_profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "reported_medications_pre_consultation_id_fkey";
            columns: ["pre_consultation_id"];
            isOneToOne: false;
            referencedRelation: "pre_consultations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "reported_medications_report_id_fkey";
            columns: ["report_id"];
            isOneToOne: false;
            referencedRelation: "pre_consultation_reports";
            referencedColumns: ["id"];
          },
        ];
      };
      reported_symptoms: {
        Row: {
          body_region: string | null;
          created_at: string;
          id: string;
          name: string;
          onset: string | null;
          patient_id: string;
          patient_quote: string;
          pre_consultation_id: string;
          report_id: string;
          severity: Database["public"]["Enums"]["symptom_severity"];
        };
        ComputedFields: never;
        Insert: {
          body_region?: string | null;
          created_at?: string;
          id?: string;
          name: string;
          onset?: string | null;
          patient_id: string;
          patient_quote: string;
          pre_consultation_id: string;
          report_id: string;
          severity?: Database["public"]["Enums"]["symptom_severity"];
        };
        Update: {
          body_region?: string | null;
          created_at?: string;
          id?: string;
          name?: string;
          onset?: string | null;
          patient_id?: string;
          patient_quote?: string;
          pre_consultation_id?: string;
          report_id?: string;
          severity?: Database["public"]["Enums"]["symptom_severity"];
        };
        Relationships: [
          {
            foreignKeyName: "reported_symptoms_patient_id_fkey";
            columns: ["patient_id"];
            isOneToOne: false;
            referencedRelation: "patient_profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "reported_symptoms_pre_consultation_id_fkey";
            columns: ["pre_consultation_id"];
            isOneToOne: false;
            referencedRelation: "pre_consultations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "reported_symptoms_report_id_fkey";
            columns: ["report_id"];
            isOneToOne: false;
            referencedRelation: "pre_consultation_reports";
            referencedColumns: ["id"];
          },
        ];
      };
      result_reviews: {
        Row: {
          comment_for_patient: string | null;
          created_at: string;
          hospital_id: string;
          id: string;
          patient_id: string;
          result_id: string;
          reviewed_by: string;
        };
        ComputedFields: never;
        Insert: {
          comment_for_patient?: string | null;
          created_at?: string;
          hospital_id: string;
          id?: string;
          patient_id: string;
          result_id: string;
          reviewed_by: string;
        };
        Update: {
          comment_for_patient?: string | null;
          created_at?: string;
          hospital_id?: string;
          id?: string;
          patient_id?: string;
          result_id?: string;
          reviewed_by?: string;
        };
        Relationships: [
          {
            foreignKeyName: "result_reviews_hospital_id_fkey";
            columns: ["hospital_id"];
            isOneToOne: false;
            referencedRelation: "hospitals";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "result_reviews_patient_id_fkey";
            columns: ["patient_id"];
            isOneToOne: false;
            referencedRelation: "patient_profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "result_reviews_result_id_fkey";
            columns: ["result_id"];
            isOneToOne: true;
            referencedRelation: "investigation_results";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "result_reviews_reviewed_by_fkey";
            columns: ["reviewed_by"];
            isOneToOne: false;
            referencedRelation: "clinician_directory";
            referencedColumns: ["user_id"];
          },
          {
            foreignKeyName: "result_reviews_reviewed_by_fkey";
            columns: ["reviewed_by"];
            isOneToOne: false;
            referencedRelation: "doctor_profiles";
            referencedColumns: ["user_id"];
          },
        ];
      };
      retention_rules: {
        Row: {
          confirmed_by: string | null;
          created_at: string;
          id: string;
          jurisdiction_code: string;
          legal_basis: string;
          record_kind: string;
          retain_years: number | null;
        };
        ComputedFields: never;
        Insert: {
          confirmed_by?: string | null;
          created_at?: string;
          id?: string;
          jurisdiction_code: string;
          legal_basis: string;
          record_kind: string;
          retain_years?: number | null;
        };
        Update: {
          confirmed_by?: string | null;
          created_at?: string;
          id?: string;
          jurisdiction_code?: string;
          legal_basis?: string;
          record_kind?: string;
          retain_years?: number | null;
        };
        Relationships: [
          {
            foreignKeyName: "retention_rules_jurisdiction_code_fkey";
            columns: ["jurisdiction_code"];
            isOneToOne: false;
            referencedRelation: "jurisdictions";
            referencedColumns: ["code"];
          },
        ];
      };
      security_alerts: {
        Row: {
          acknowledged_at: string | null;
          acknowledged_by: string | null;
          acknowledgement: string | null;
          created_at: string;
          hospital_id: string | null;
          id: string;
          kind: Database["public"]["Enums"]["security_alert_kind"];
          observed: number;
          subject_key: string | null;
          threshold: number;
        };
        ComputedFields: never;
        Insert: {
          acknowledged_at?: string | null;
          acknowledged_by?: string | null;
          acknowledgement?: string | null;
          created_at?: string;
          hospital_id?: string | null;
          id?: string;
          kind: Database["public"]["Enums"]["security_alert_kind"];
          observed: number;
          subject_key?: string | null;
          threshold: number;
        };
        Update: {
          acknowledged_at?: string | null;
          acknowledged_by?: string | null;
          acknowledgement?: string | null;
          created_at?: string;
          hospital_id?: string | null;
          id?: string;
          kind?: Database["public"]["Enums"]["security_alert_kind"];
          observed?: number;
          subject_key?: string | null;
          threshold?: number;
        };
        Relationships: [
          {
            foreignKeyName: "security_alerts_acknowledged_by_fkey";
            columns: ["acknowledged_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "security_alerts_hospital_id_fkey";
            columns: ["hospital_id"];
            isOneToOne: false;
            referencedRelation: "hospitals";
            referencedColumns: ["id"];
          },
        ];
      };
      sharing_consent_items: {
        Row: {
          consent_id: string;
          created_at: string;
          id: string;
          resource_id: string | null;
          resource_type: Database["public"]["Enums"]["record_resource_type"];
        };
        ComputedFields: never;
        Insert: {
          consent_id: string;
          created_at?: string;
          id?: string;
          resource_id?: string | null;
          resource_type: Database["public"]["Enums"]["record_resource_type"];
        };
        Update: {
          consent_id?: string;
          created_at?: string;
          id?: string;
          resource_id?: string | null;
          resource_type?: Database["public"]["Enums"]["record_resource_type"];
        };
        Relationships: [
          {
            foreignKeyName: "sharing_consent_items_consent_id_fkey";
            columns: ["consent_id"];
            isOneToOne: false;
            referencedRelation: "sharing_consents";
            referencedColumns: ["id"];
          },
        ];
      };
      sharing_consents: {
        Row: {
          created_at: string;
          created_by: string;
          created_via: Database["public"]["Enums"]["consent_created_via"];
          expires_at: string | null;
          granted_at: string;
          grantee_hospital_id: string | null;
          grantee_professional_id: string | null;
          id: string;
          patient_id: string;
          policy_id: string;
          purpose: Database["public"]["Enums"]["consent_purpose"];
          revoked_at: string | null;
          revoked_reason: string | null;
          scope: Database["public"]["Enums"]["consent_scope"];
          status: Database["public"]["Enums"]["consent_status"];
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          created_by: string;
          created_via: Database["public"]["Enums"]["consent_created_via"];
          expires_at?: string | null;
          granted_at?: string;
          grantee_hospital_id?: string | null;
          grantee_professional_id?: string | null;
          id?: string;
          patient_id: string;
          policy_id: string;
          purpose?: Database["public"]["Enums"]["consent_purpose"];
          revoked_at?: string | null;
          revoked_reason?: string | null;
          scope: Database["public"]["Enums"]["consent_scope"];
          status?: Database["public"]["Enums"]["consent_status"];
        };
        Update: {
          created_at?: string;
          created_by?: string;
          created_via?: Database["public"]["Enums"]["consent_created_via"];
          expires_at?: string | null;
          granted_at?: string;
          grantee_hospital_id?: string | null;
          grantee_professional_id?: string | null;
          id?: string;
          patient_id?: string;
          policy_id?: string;
          purpose?: Database["public"]["Enums"]["consent_purpose"];
          revoked_at?: string | null;
          revoked_reason?: string | null;
          scope?: Database["public"]["Enums"]["consent_scope"];
          status?: Database["public"]["Enums"]["consent_status"];
        };
        Relationships: [
          {
            foreignKeyName: "sharing_consents_created_by_fkey";
            columns: ["created_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "sharing_consents_grantee_hospital_id_fkey";
            columns: ["grantee_hospital_id"];
            isOneToOne: false;
            referencedRelation: "hospitals";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "sharing_consents_grantee_professional_id_fkey";
            columns: ["grantee_professional_id"];
            isOneToOne: false;
            referencedRelation: "clinician_directory";
            referencedColumns: ["user_id"];
          },
          {
            foreignKeyName: "sharing_consents_grantee_professional_id_fkey";
            columns: ["grantee_professional_id"];
            isOneToOne: false;
            referencedRelation: "doctor_profiles";
            referencedColumns: ["user_id"];
          },
          {
            foreignKeyName: "sharing_consents_patient_id_fkey";
            columns: ["patient_id"];
            isOneToOne: false;
            referencedRelation: "patient_profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "sharing_consents_policy_id_fkey";
            columns: ["policy_id"];
            isOneToOne: false;
            referencedRelation: "consent_policies";
            referencedColumns: ["id"];
          },
        ];
      };
      staff_invitations: {
        Row: {
          accepted_at: string | null;
          accepted_by: string | null;
          created_at: string;
          department_id: string | null;
          email: string;
          expires_at: string;
          full_name: string;
          hospital_id: string;
          id: string;
          invited_by: string;
          revoked_at: string | null;
          revoked_by: string | null;
          role: Database["public"]["Enums"]["membership_role"];
          status: Database["public"]["Enums"]["invitation_status"];
        };
        ComputedFields: never;
        Insert: {
          accepted_at?: string | null;
          accepted_by?: string | null;
          created_at?: string;
          department_id?: string | null;
          email: string;
          expires_at?: string;
          full_name: string;
          hospital_id: string;
          id?: string;
          invited_by: string;
          revoked_at?: string | null;
          revoked_by?: string | null;
          role: Database["public"]["Enums"]["membership_role"];
          status?: Database["public"]["Enums"]["invitation_status"];
        };
        Update: {
          accepted_at?: string | null;
          accepted_by?: string | null;
          created_at?: string;
          department_id?: string | null;
          email?: string;
          expires_at?: string;
          full_name?: string;
          hospital_id?: string;
          id?: string;
          invited_by?: string;
          revoked_at?: string | null;
          revoked_by?: string | null;
          role?: Database["public"]["Enums"]["membership_role"];
          status?: Database["public"]["Enums"]["invitation_status"];
        };
        Relationships: [
          {
            foreignKeyName: "staff_invitations_accepted_by_fkey";
            columns: ["accepted_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "staff_invitations_department_id_fkey";
            columns: ["department_id"];
            isOneToOne: false;
            referencedRelation: "departments";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "staff_invitations_hospital_id_fkey";
            columns: ["hospital_id"];
            isOneToOne: false;
            referencedRelation: "hospitals";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "staff_invitations_invited_by_fkey";
            columns: ["invited_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "staff_invitations_revoked_by_fkey";
            columns: ["revoked_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      treatment_outcomes: {
        Row: {
          created_at: string;
          encounter_id: string;
          hospital_id: string;
          id: string;
          note: string | null;
          patient_id: string;
          rating: Database["public"]["Enums"]["outcome_rating"];
          recorded_by: string;
          reported_by: Database["public"]["Enums"]["record_reporter"];
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          encounter_id: string;
          hospital_id: string;
          id?: string;
          note?: string | null;
          patient_id: string;
          rating: Database["public"]["Enums"]["outcome_rating"];
          recorded_by: string;
          reported_by: Database["public"]["Enums"]["record_reporter"];
        };
        Update: {
          created_at?: string;
          encounter_id?: string;
          hospital_id?: string;
          id?: string;
          note?: string | null;
          patient_id?: string;
          rating?: Database["public"]["Enums"]["outcome_rating"];
          recorded_by?: string;
          reported_by?: Database["public"]["Enums"]["record_reporter"];
        };
        Relationships: [
          {
            foreignKeyName: "treatment_outcomes_encounter_id_fkey";
            columns: ["encounter_id"];
            isOneToOne: false;
            referencedRelation: "encounters";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "treatment_outcomes_hospital_id_fkey";
            columns: ["hospital_id"];
            isOneToOne: false;
            referencedRelation: "hospitals";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "treatment_outcomes_patient_id_fkey";
            columns: ["patient_id"];
            isOneToOne: false;
            referencedRelation: "patient_profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "treatment_outcomes_recorded_by_fkey";
            columns: ["recorded_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      urgent_flags: {
        Row: {
          code: string;
          created_at: string;
          detail: string | null;
          hospital_id: string;
          id: string;
          patient_id: string;
          pre_consultation_id: string;
          source: Database["public"]["Enums"]["urgent_flag_source"];
        };
        ComputedFields: never;
        Insert: {
          code: string;
          created_at?: string;
          detail?: string | null;
          hospital_id: string;
          id?: string;
          patient_id: string;
          pre_consultation_id: string;
          source: Database["public"]["Enums"]["urgent_flag_source"];
        };
        Update: {
          code?: string;
          created_at?: string;
          detail?: string | null;
          hospital_id?: string;
          id?: string;
          patient_id?: string;
          pre_consultation_id?: string;
          source?: Database["public"]["Enums"]["urgent_flag_source"];
        };
        Relationships: [
          {
            foreignKeyName: "urgent_flags_hospital_id_fkey";
            columns: ["hospital_id"];
            isOneToOne: false;
            referencedRelation: "hospitals";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "urgent_flags_patient_id_fkey";
            columns: ["patient_id"];
            isOneToOne: false;
            referencedRelation: "patient_profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "urgent_flags_pre_consultation_id_fkey";
            columns: ["pre_consultation_id"];
            isOneToOne: false;
            referencedRelation: "pre_consultations";
            referencedColumns: ["id"];
          },
        ];
      };
    };
    Views: {
      clinician_directory: {
        Row: {
          department_name: string | null;
          full_name: string;
          hospital_id: string;
          hospital_name: string;
          specialty: string | null;
          user_id: string;
        };
        ComputedFields: never;
        Relationships: [
          {
            foreignKeyName: "doctor_profiles_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: true;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "hospital_memberships_hospital_id_fkey";
            columns: ["hospital_id"];
            isOneToOne: false;
            referencedRelation: "hospitals";
            referencedColumns: ["id"];
          },
        ];
      };
      doctor_licence_overview: {
        Row: {
          authority_id: string | null;
          authority_registry_url: string | null;
          doctor_id: string;
          document_path: string | null;
          expires_on: string;
          id: string;
          issued_on: string | null;
          jurisdiction_code: string;
          last_decision: Database["public"]["Enums"]["licence_review_decision"] | null;
          last_evidence_reference: string | null;
          last_method: Database["public"]["Enums"]["licence_verification_method"] | null;
          last_reason: string | null;
          last_reviewed_at: string | null;
          last_reviewer_id: string | null;
          licence_number: string;
          licensing_body: string | null;
          status: Database["public"]["Enums"]["licence_status"] | null;
          submitted_at: string;
          submitted_by: string;
        };
        ComputedFields: never;
        Relationships: [
          {
            foreignKeyName: "doctor_licences_authority_id_fkey";
            columns: ["authority_id"];
            isOneToOne: false;
            referencedRelation: "licensing_authorities";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "doctor_licences_doctor_id_fkey";
            columns: ["doctor_id"];
            isOneToOne: false;
            referencedRelation: "clinician_directory";
            referencedColumns: ["user_id"];
          },
          {
            foreignKeyName: "doctor_licences_doctor_id_fkey";
            columns: ["doctor_id"];
            isOneToOne: false;
            referencedRelation: "doctor_profiles";
            referencedColumns: ["user_id"];
          },
          {
            foreignKeyName: "doctor_licences_jurisdiction_code_fkey";
            columns: ["jurisdiction_code"];
            isOneToOne: false;
            referencedRelation: "jurisdictions";
            referencedColumns: ["code"];
          },
          {
            foreignKeyName: "doctor_licences_submitted_by_fkey";
            columns: ["submitted_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "licence_reviews_reviewer_id_fkey";
            columns: ["last_reviewer_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
    };
    Functions: {
      accept_ai_processing: { Args: Record<PropertyKey, never>; Returns: string };
      accept_policies: { Args: { p_policy_ids: string[] }; Returns: undefined };
      accept_staff_invitation: { Args: { p_invitation_id: string }; Returns: undefined };
      acknowledge_security_alert: {
        Args: { p_alert_id: string; p_note?: string };
        Returns: undefined;
      };
      add_diagnosis: {
        Args: {
          p_description: string;
          p_encounter_id: string;
          p_icd10_code?: string;
          p_notes?: string;
          p_status?: Database["public"]["Enums"]["diagnosis_status"];
        };
        Returns: string;
      };
      add_doctor_schedule: {
        Args: {
          p_department_id?: string;
          p_doctor_id: string;
          p_end_time: string;
          p_hospital_id: string;
          p_slot_minutes: number;
          p_start_time: string;
          p_valid_from?: string;
          p_valid_to?: string;
          p_weekdays: number[];
        };
        Returns: string[];
      };
      add_medication: {
        Args: {
          p_frequency?: string;
          p_hospital_id: string;
          p_instructions?: string;
          p_medicine: string;
          p_patient_id: string;
          p_route?: string;
          p_started_on?: string;
          p_strength?: string;
        };
        Returns: string;
      };
      add_my_medication: {
        Args: {
          p_frequency?: string;
          p_instructions?: string;
          p_medicine: string;
          p_started_on?: string;
          p_strength?: string;
        };
        Returns: string;
      };
      add_prescription: {
        Args: {
          p_allergy_acknowledged?: boolean;
          p_duration?: string;
          p_encounter_id: string;
          p_frequency: string;
          p_instructions?: string;
          p_medicine: string;
          p_quantity?: string;
          p_route: string;
          p_strength?: string;
        };
        Returns: string;
      };
      ai_record_turn: {
        Args: {
          p_cost_micro_usd: number;
          p_guard_result: string;
          p_input_tokens: number;
          p_intake_state: Json;
          p_model: string;
          p_output_tokens: number;
          p_patient_message_en: string;
          p_patient_message_id: number;
          p_pre_consultation_id: string;
          p_prompt_version: string;
          p_reply: string;
          p_reply_en: string;
        };
        Returns: number;
      };
      ai_record_urgent: {
        Args: {
          p_code: string;
          p_cost_micro_usd?: number;
          p_detail: string;
          p_input_tokens?: number;
          p_message: string;
          p_model?: string;
          p_output_tokens?: number;
          p_pre_consultation_id: string;
          p_source: Database["public"]["Enums"]["urgent_flag_source"];
        };
        Returns: undefined;
      };
      ai_save_report: {
        Args: {
          p_content: Json;
          p_cost_micro_usd: number;
          p_input_tokens: number;
          p_model: string;
          p_output_tokens: number;
          p_pre_consultation_id: string;
        };
        Returns: number;
      };
      ai_usage_today_micro_usd: { Args: Record<PropertyKey, never>; Returns: number };
      amend_encounter: { Args: { p_encounter_id: string; p_reason: string }; Returns: string };
      answer_data_request: {
        Args: {
          p_request_id: string;
          p_response: string;
          p_status: Database["public"]["Enums"]["data_request_status"];
        };
        Returns: undefined;
      };
      append_patient_message: {
        Args: { p_content: string; p_pre_consultation_id: string };
        Returns: number;
      };
      approve_fhir_client: { Args: { p_client_id: string }; Returns: undefined };
      assign_doctor: {
        Args: { p_doctor_id: string; p_hospital_id: string; p_patient_id: string };
        Returns: string;
      };
      attach_licence_document: {
        Args: { p_licence_id: string; p_path: string };
        Returns: undefined;
      };
      begin_phone_verification: { Args: { p_phone: string; p_user_id: string }; Returns: string };
      book_appointment: {
        Args: {
          p_confirm_registration?: boolean;
          p_doctor_id: string;
          p_hospital_id: string;
          p_reason?: string;
          p_starts_at: string;
        };
        Returns: string;
      };
      can_view_patient_record: {
        Args: {
          p_patient_id: string;
          p_record_hospital_id: string;
          p_resource_id: string;
          p_resource_type: Database["public"]["Enums"]["record_resource_type"];
        };
        Returns: boolean;
      };
      cancel_appointment: {
        Args: { p_appointment_id: string; p_reason: string };
        Returns: undefined;
      };
      change_allergy_status: {
        Args: {
          p_allergy_id: string;
          p_hospital_id: string;
          p_kind: Database["public"]["Enums"]["record_change_kind"];
          p_reason: string;
        };
        Returns: string;
      };
      check_auth_rate_limit: {
        Args: { p_action: string; p_email_hash: string; p_ip_hash: string };
        Returns: boolean;
      };
      claim_notification_deliveries: {
        Args: { p_limit?: number };
        Returns: {
          category: Database["public"]["Enums"]["notification_category"];
          channel: Database["public"]["Enums"]["notification_channel"];
          email: string;
          id: string;
          item_count: number;
          locale: string;
          phone: string;
          template: string;
          user_id: string;
        }[];
      };
      claim_operator_reports: {
        Args: { p_limit?: number };
        Returns: {
          admin_emails: string[];
          body: Json;
          id: string;
          kind: string;
        }[];
      };
      claim_patient_record: { Args: { p_code: string; p_date_of_birth: string }; Returns: Json };
      close_conversation: {
        Args: { p_conversation_id: string; p_note?: string };
        Returns: undefined;
      };
      close_my_chart_sessions: { Args: Record<PropertyKey, never>; Returns: number };
      close_patient_chart: { Args: { p_session_id: string }; Returns: undefined };
      complete_notification_delivery: {
        Args: { p_error?: string; p_id: string; p_outcome: string };
        Returns: Database["public"]["Enums"]["delivery_status"];
      };
      complete_operator_report: { Args: { p_id: string; p_sent: boolean }; Returns: undefined };
      configure_delivery_worker: { Args: { p_secret: string; p_url: string }; Returns: undefined };
      confirm_data_request_refusal: { Args: { p_request_id: string }; Returns: undefined };
      confirm_my_phone: { Args: { p_code: string }; Returns: boolean };
      consume_mfa_reset: { Args: { p_user_id: string }; Returns: boolean };
      create_appointment: {
        Args: {
          p_date: string;
          p_department_id?: string;
          p_doctor_id: string;
          p_hospital_id: string;
          p_minutes: number;
          p_patient_id: string;
          p_reason?: string;
          p_time: string;
        };
        Returns: string;
      };
      create_department: { Args: { p_hospital_id: string; p_name: string }; Returns: string };
      create_hospital: { Args: { p_name: string; p_slug: string }; Returns: string };
      create_mfa_recovery_codes: { Args: Record<PropertyKey, never>; Returns: string[] };
      create_my_patient_profile: {
        Args: {
          p_date_of_birth: string;
          p_emergency_contact_name?: string;
          p_emergency_contact_phone?: string;
          p_emergency_contact_relationship?: string;
          p_sex_at_birth: Database["public"]["Enums"]["sex_at_birth"];
        };
        Returns: string;
      };
      create_staff_invitation: {
        Args: {
          p_department_id?: string;
          p_email: string;
          p_full_name: string;
          p_hospital_id: string;
          p_role: Database["public"]["Enums"]["membership_role"];
        };
        Returns: string;
      };
      deployment_status: {
        Args: Record<PropertyKey, never>;
        Returns: {
          schema_version: string;
          seed_accounts_present: boolean;
        }[];
      };
      discard_encounter_draft: { Args: { p_encounter_id: string }; Returns: undefined };
      end_care_assignment: { Args: { p_assignment_id: string }; Returns: undefined };
      end_doctor_schedule: { Args: { p_schedule_id: string }; Returns: undefined };
      fhir_client_for_auth: {
        Args: { p_client_id: string };
        Returns: {
          hospital_active: boolean;
          hospital_id: string;
          jwks: Json;
          resource_types: string[];
          status: Database["public"]["Enums"]["fhir_client_status"];
        }[];
      };
      fhir_document_for_download: {
        Args: { p_client_id: string; p_document_id: string };
        Returns: {
          mime_type: string;
          storage_path: string;
        }[];
      };
      fhir_everything: { Args: { p_client_id: string; p_patient_id: string }; Returns: Json };
      fhir_search: {
        Args: {
          p_client_id: string;
          p_id?: string;
          p_identifier?: string;
          p_limit?: number;
          p_offset?: number;
          p_patient_id?: string;
          p_since?: string;
          p_type: string;
        };
        Returns: Json;
      };
      get_available_slots: {
        Args: {
          p_days?: number;
          p_department_id?: string;
          p_doctor_id?: string;
          p_from?: string;
          p_hospital_id: string;
        };
        Returns: {
          department_id: string;
          department_name: string;
          doctor_id: string;
          doctor_name: string;
          ends_at: string;
          starts_at: string;
        }[];
      };
      get_delivery_counts: {
        Args: { p_days?: number };
        Returns: {
          channel: Database["public"]["Enums"]["notification_channel"];
          status: Database["public"]["Enums"]["delivery_status"];
          total: number;
        }[];
      };
      get_doctor_appointments: {
        Args: { p_from?: string; p_to?: string };
        Returns: {
          department_name: string;
          ends_at: string;
          hospital_id: string;
          hospital_name: string;
          id: string;
          patient_id: string;
          patient_name: string;
          reason: string;
          record_number: string;
          shared_report_id: string;
          starts_at: string;
          status: Database["public"]["Enums"]["appointment_status"];
          timezone: string;
        }[];
      };
      get_emergency_access_reviews: {
        Args: { p_pending_only?: boolean };
        Returns: {
          closed_at: string;
          doctor_name: string;
          expires_at: string;
          hospital_id: string;
          hospital_name: string;
          justification: string;
          notes: string;
          opened_at: string;
          outcome: Database["public"]["Enums"]["emergency_review_outcome"];
          record_number: string;
          reviewed_at: string;
          reviewer_name: string;
          session_id: string;
        }[];
      };
      get_fhir_client_usage: {
        Args: { p_days?: number };
        Returns: {
          client_id: string;
          patients: number;
          requests: number;
        }[];
      };
      get_hospital_appointments: {
        Args: {
          p_appointment_id?: string;
          p_from?: string;
          p_hospital_id: string;
          p_statuses?: Database["public"]["Enums"]["appointment_status"][];
          p_to?: string;
        };
        Returns: {
          cancellation_reason: string;
          cancelled_at: string;
          checked_in_at: string;
          completed_at: string;
          created_at: string;
          created_via: Database["public"]["Enums"]["appointment_created_via"];
          department_id: string;
          department_name: string;
          doctor_can_practise: boolean;
          doctor_id: string;
          doctor_name: string;
          ends_at: string;
          id: string;
          patient_id: string;
          patient_name: string;
          preferred_date: string;
          preferred_period: Database["public"]["Enums"]["day_period"];
          reason: string;
          record_number: string;
          started_at: string;
          starts_at: string;
          status: Database["public"]["Enums"]["appointment_status"];
        }[];
      };
      get_licence_verification_queue: {
        Args: { p_include_reviewed?: boolean; p_licence_id?: string };
        Returns: {
          authority_name: string;
          authority_registry_url: string;
          doctor_id: string;
          doctor_name: string;
          document_path: string;
          expires_on: string;
          hospitals: string[];
          issued_on: string;
          jurisdiction_code: string;
          licence_id: string;
          licence_number: string;
          status: Database["public"]["Enums"]["licence_status"];
          submitted_at: string;
          submitted_by_name: string;
          submitted_on_behalf: boolean;
        }[];
      };
      get_my_access_history: {
        Args: { p_limit?: number };
        Returns: {
          accessor_name: string;
          basis: Database["public"]["Enums"]["access_basis"];
          closed_at: string;
          expires_at: string;
          hospital_name: string;
          id: string;
          justification: string;
          opened_at: string;
          reason: string;
          review_outcome: Database["public"]["Enums"]["emergency_review_outcome"];
          reviewed_at: string;
        }[];
      };
      get_my_appointments: {
        Args: Record<PropertyKey, never>;
        Returns: {
          cancellation_reason: string;
          cancelled_by_me: boolean;
          created_at: string;
          created_via: Database["public"]["Enums"]["appointment_created_via"];
          department_name: string;
          doctor_name: string;
          ends_at: string;
          hospital_id: string;
          hospital_name: string;
          id: string;
          pre_consultation_id: string;
          pre_consultation_status: Database["public"]["Enums"]["pre_consultation_status"];
          preferred_date: string;
          preferred_period: Database["public"]["Enums"]["day_period"];
          reason: string;
          starts_at: string;
          status: Database["public"]["Enums"]["appointment_status"];
          timezone: string;
        }[];
      };
      get_my_consent_detail: { Args: { p_consent_id: string }; Returns: Json };
      get_my_contact: {
        Args: Record<PropertyKey, never>;
        Returns: {
          email_paused: boolean;
          phone_masked: string;
          phone_pending: boolean;
          phone_verified: boolean;
          sms_paused: boolean;
        }[];
      };
      get_my_invitations: {
        Args: Record<PropertyKey, never>;
        Returns: {
          department_name: string;
          expires_at: string;
          hospital_id: string;
          hospital_name: string;
          id: string;
          role: Database["public"]["Enums"]["membership_role"];
        }[];
      };
      get_my_mfa_status: {
        Args: Record<PropertyKey, never>;
        Returns: {
          enrolled: boolean;
          recovery_codes_left: number;
          required: boolean;
          strong: boolean;
        }[];
      };
      get_my_roles: { Args: Record<PropertyKey, never>; Returns: Json };
      get_my_session_policy: { Args: Record<PropertyKey, never>; Returns: number };
      get_my_sharing_consents: {
        Args: Record<PropertyKey, never>;
        Returns: {
          created_via: Database["public"]["Enums"]["consent_created_via"];
          expires_at: string;
          granted_at: string;
          grantee_hospital: string;
          grantee_kind: string;
          grantee_name: string;
          id: string;
          is_expired: boolean;
          item_count: number;
          revoked_at: string;
          scope: Database["public"]["Enums"]["consent_scope"];
          status: Database["public"]["Enums"]["consent_status"];
        }[];
      };
      get_my_system_access: {
        Args: { p_days?: number };
        Returns: {
          client_name: string;
          day: string;
          hospital_name: string;
          requests: number;
        }[];
      };
      get_my_workload: {
        Args: Record<PropertyKey, never>;
        Returns: {
          metric: string;
          value: number;
        }[];
      };
      get_operational_metrics: {
        Args: { p_hospital_id?: string; p_weeks?: number };
        Returns: {
          metric: string;
          period_start: string;
          suppressed: boolean;
          value: number;
        }[];
      };
      get_patient_shared_reports: {
        Args: { p_patient_id: string };
        Returns: {
          appointment_id: string;
          appointment_starts_at: string;
          pre_consultation_id: string;
          shared_at: string;
        }[];
      };
      get_pre_consultation_report: { Args: { p_pre_consultation_id: string }; Returns: Json };
      get_record_authors: {
        Args: { p_ids: string[] };
        Returns: {
          full_name: string;
          id: string;
        }[];
      };
      get_safety_counts: {
        Args: { p_hospital_id?: string };
        Returns: {
          corrections_open: number;
          corrections_overdue: number;
          emergencies_unreviewed: number;
          rights_open: number;
          rights_overdue: number;
        }[];
      };
      get_sharing_recipients: {
        Args: Record<PropertyKey, never>;
        Returns: {
          detail: string;
          id: string;
          kind: string;
          name: string;
        }[];
      };
      grant_licence_verifier: {
        Args: { p_email: string; p_jurisdiction_code: string };
        Returns: string;
      };
      grant_sharing_consent: {
        Args: {
          p_created_via?: Database["public"]["Enums"]["consent_created_via"];
          p_expires_at?: string;
          p_grantee_hospital_id?: string;
          p_grantee_professional_id?: string;
          p_items?: Json;
          p_policy_id: string;
          p_scope: Database["public"]["Enums"]["consent_scope"];
        };
        Returns: string;
      };
      issue_patient_link_code: {
        Args: { p_hospital_id: string; p_patient_id: string };
        Returns: string;
      };
      mark_notifications_read: { Args: { p_ids?: string[] }; Returns: number };
      mark_pre_consultation_reviewed: { Args: { p_encounter_id: string }; Returns: undefined };
      open_document: { Args: { p_document_id: string }; Returns: string };
      open_emergency_chart: {
        Args: { p_hospital_id: string; p_justification: string; p_record_number: string };
        Returns: string;
      };
      open_patient_chart: {
        Args: {
          p_emergency?: boolean;
          p_hospital_id: string;
          p_justification?: string;
          p_patient_id: string;
          p_reason?: string;
        };
        Returns: string;
      };
      order_investigation: {
        Args: {
          p_clinical_notes?: string;
          p_encounter_id: string;
          p_kind: Database["public"]["Enums"]["investigation_kind"];
          p_name: string;
        };
        Returns: string;
      };
      preview_consent_exposure: {
        Args: {
          p_resource_types?: Database["public"]["Enums"]["record_resource_type"][];
          p_scope: Database["public"]["Enums"]["consent_scope"];
        };
        Returns: {
          includes_future: boolean;
          record_count: number;
          resource_type: Database["public"]["Enums"]["record_resource_type"];
        }[];
      };
      record_allergy: {
        Args: {
          p_encounter_id?: string;
          p_hospital_id: string;
          p_patient_id: string;
          p_reaction?: string;
          p_reported_allergy_id?: string;
          p_severity?: Database["public"]["Enums"]["symptom_severity"];
          p_substance: string;
        };
        Returns: string;
      };
      record_clinical_outcome: {
        Args: {
          p_encounter_id: string;
          p_note?: string;
          p_rating: Database["public"]["Enums"]["outcome_rating"];
        };
        Returns: string;
      };
      record_conversation_view: { Args: { p_conversation_id: string }; Returns: undefined };
      record_document_scan: {
        Args: { p_clean: boolean; p_document_id: string; p_engine: string; p_signature?: string };
        Returns: Database["public"]["Enums"]["document_status"];
      };
      record_fhir_assertion: {
        Args: { p_client_id: string; p_expires_at: string; p_jti: string };
        Returns: undefined;
      };
      record_investigation_result: {
        Args: {
          p_comment?: string;
          p_correction_reason?: string;
          p_interpretation: Database["public"]["Enums"]["result_interpretation"];
          p_investigation_id: string;
          p_release?: boolean;
          p_result_text: string;
          p_resulted_on: string;
          p_supersedes_id?: string;
        };
        Returns: string;
      };
      record_my_data_export: { Args: Record<PropertyKey, never>; Returns: string };
      record_sign_in_failure: {
        Args: { p_email_hash: string; p_ip_hash: string };
        Returns: undefined;
      };
      redeem_mfa_recovery_code: { Args: { p_code: string }; Returns: boolean };
      register_document: {
        Args: {
          p_category: Database["public"]["Enums"]["document_category"];
          p_encounter_id?: string;
          p_hospital_id?: string;
          p_mime_type: string;
          p_patient_id: string;
          p_size_bytes: number;
          p_title: string;
        };
        Returns: {
          document_id: string;
          storage_path: string;
        }[];
      };
      register_existing_patient: {
        Args: {
          p_date_of_birth: string;
          p_hospital_id: string;
          p_hospital_mrn?: string;
          p_record_number: string;
        };
        Returns: Json;
      };
      register_fhir_client: {
        Args: { p_hospital_id: string; p_jwks: Json; p_name: string; p_resource_types?: string[] };
        Returns: string;
      };
      register_new_patient: {
        Args: {
          p_date_of_birth: string;
          p_emergency_contact_name?: string;
          p_emergency_contact_phone?: string;
          p_emergency_contact_relationship?: string;
          p_full_name: string;
          p_hospital_id: string;
          p_hospital_mrn?: string;
          p_phone?: string;
          p_sex_at_birth: Database["public"]["Enums"]["sex_at_birth"];
        };
        Returns: string;
      };
      remove_encounter_item: {
        Args: { p_encounter_id: string; p_item_id: string; p_kind: string };
        Returns: undefined;
      };
      remove_my_phone: { Args: Record<PropertyKey, never>; Returns: undefined };
      report_treatment_outcome: {
        Args: {
          p_encounter_id: string;
          p_note?: string;
          p_rating: Database["public"]["Enums"]["outcome_rating"];
        };
        Returns: string;
      };
      request_appointment: {
        Args: {
          p_confirm_registration?: boolean;
          p_department_id?: string;
          p_hospital_id: string;
          p_preferred_date: string;
          p_preferred_period?: Database["public"]["Enums"]["day_period"];
          p_reason?: string;
        };
        Returns: string;
      };
      reset_staff_mfa: { Args: { p_reason: string; p_user_id: string }; Returns: undefined };
      resume_my_channel: {
        Args: { p_channel: Database["public"]["Enums"]["notification_channel"] };
        Returns: undefined;
      };
      review_doctor_licence: {
        Args: {
          p_decision: Database["public"]["Enums"]["licence_review_decision"];
          p_evidence_reference?: string;
          p_licence_id: string;
          p_method?: Database["public"]["Enums"]["licence_verification_method"];
          p_reason?: string;
        };
        Returns: Database["public"]["Enums"]["licence_status"];
      };
      review_emergency_access: {
        Args: {
          p_notes?: string;
          p_outcome: Database["public"]["Enums"]["emergency_review_outcome"];
          p_session_id: string;
        };
        Returns: string;
      };
      review_investigation_result: {
        Args: { p_comment?: string; p_result_id: string };
        Returns: undefined;
      };
      revoke_fhir_client: { Args: { p_client_id: string; p_reason: string }; Returns: undefined };
      revoke_licence_verifier: {
        Args: { p_reason: string; p_verifier_id: string };
        Returns: undefined;
      };
      revoke_sharing_consent: {
        Args: { p_consent_id: string; p_reason?: string };
        Returns: undefined;
      };
      revoke_staff_invitation: { Args: { p_invitation_id: string }; Returns: undefined };
      save_encounter_draft: {
        Args: {
          p_assessment: string;
          p_encounter_id: string;
          p_examination: string;
          p_follow_up: string;
          p_history: string;
          p_patient_summary: string;
          p_plan: string;
          p_reason_for_visit: string;
        };
        Returns: undefined;
      };
      save_my_doctor_profile: { Args: { p_specialty: string }; Returns: undefined };
      save_report_edit: {
        Args: { p_content: Json; p_pre_consultation_id: string };
        Returns: number;
      };
      schedule_appointment: {
        Args: {
          p_appointment_id: string;
          p_date: string;
          p_doctor_id: string;
          p_minutes: number;
          p_reason?: string;
          p_time: string;
        };
        Returns: undefined;
      };
      send_message: {
        Args: { p_body: string; p_conversation_id: string; p_red_flag?: string };
        Returns: string;
      };
      send_operator_reports_now: { Args: Record<PropertyKey, never>; Returns: undefined };
      set_encounter_body_marks: {
        Args: { p_encounter_id: string; p_marks: Json };
        Returns: number;
      };
      set_hospital_status: {
        Args: {
          p_hospital_id: string;
          p_reason?: string;
          p_status: Database["public"]["Enums"]["hospital_status"];
        };
        Returns: undefined;
      };
      set_my_locale: { Args: { p_locale: string }; Returns: undefined };
      set_notification_preference: {
        Args: {
          p_category: Database["public"]["Enums"]["notification_category"];
          p_channel: Database["public"]["Enums"]["notification_channel"];
          p_enabled: boolean;
        };
        Returns: undefined;
      };
      set_pre_consultation_body_marks: {
        Args: { p_marks: Json; p_pre_consultation_id: string };
        Returns: number;
      };
      share_pre_consultation_report: {
        Args: { p_policy_id: string; p_pre_consultation_id: string };
        Returns: string;
      };
      sign_encounter: { Args: { p_encounter_id: string }; Returns: undefined };
      start_conversation: {
        Args: { p_body: string; p_hospital_id: string; p_red_flag?: string; p_subject: string };
        Returns: string;
      };
      start_encounter: {
        Args: { p_appointment_id?: string; p_hospital_id: string; p_patient_id: string };
        Returns: string;
      };
      start_pre_consultation: {
        Args: { p_appointment_id: string; p_locale?: string };
        Returns: string;
      };
      stop_medication: {
        Args: {
          p_hospital_id?: string;
          p_kind: Database["public"]["Enums"]["record_change_kind"];
          p_medication_id: string;
          p_reason: string;
        };
        Returns: string;
      };
      submit_data_request: {
        Args: {
          p_details: string;
          p_hospital_id?: string;
          p_kind: Database["public"]["Enums"]["data_request_kind"];
          p_resource_id?: string;
          p_resource_type?: Database["public"]["Enums"]["record_resource_type"];
        };
        Returns: string;
      };
      submit_doctor_licence: {
        Args: {
          p_authority_id: string;
          p_doctor_id: string;
          p_expires_on: string;
          p_issued_on?: string;
          p_licence_number: string;
        };
        Returns: string;
      };
      take_public_rate_limit: { Args: { p_bucket: string; p_ip_hash: string }; Returns: boolean };
      unsubscribe_notification: {
        Args: {
          p_category: Database["public"]["Enums"]["notification_category"];
          p_channel: Database["public"]["Enums"]["notification_channel"];
          p_user_id: string;
        };
        Returns: undefined;
      };
      update_appointment_status: {
        Args: {
          p_appointment_id: string;
          p_status: Database["public"]["Enums"]["appointment_status"];
        };
        Returns: undefined;
      };
      update_department: {
        Args: { p_active: boolean; p_department_id: string; p_name: string };
        Returns: undefined;
      };
      update_doctor_membership: {
        Args: {
          p_department_id?: string;
          p_hospital_id: string;
          p_set_department?: boolean;
          p_status?: Database["public"]["Enums"]["membership_status"];
          p_user_id: string;
        };
        Returns: undefined;
      };
      update_unlinked_patient: {
        Args: {
          p_date_of_birth: string;
          p_emergency_contact_name?: string;
          p_emergency_contact_phone?: string;
          p_emergency_contact_relationship?: string;
          p_full_name: string;
          p_patient_id: string;
          p_phone?: string;
          p_sex_at_birth: Database["public"]["Enums"]["sex_at_birth"];
        };
        Returns: undefined;
      };
      verify_audit_chain: {
        Args: Record<PropertyKey, never>;
        Returns: {
          anchors_checked: number;
          first_anchor_mismatch: number;
          first_broken_seq: number;
          last_seq: number;
          rows_checked: number;
        }[];
      };
      withdraw_ai_processing: { Args: Record<PropertyKey, never>; Returns: undefined };
      withdraw_my_document: {
        Args: { p_document_id: string; p_reason?: string };
        Returns: undefined;
      };
    };
    Enums: {
      access_basis: "consent" | "own_hospital" | "emergency";
      appointment_created_via: "patient" | "staff";
      appointment_status:
        | "requested"
        | "scheduled"
        | "checked_in"
        | "in_progress"
        | "completed"
        | "cancelled"
        | "no_show";
      body_mark_kind: "pain" | "swelling" | "rash" | "injury" | "other";
      body_side: "left" | "right" | "both";
      consent_created_via: "patient_portal" | "report_share" | "staff_recorded";
      consent_purpose: "treatment";
      consent_scope: "full_history" | "selected";
      consent_status: "active" | "revoked";
      conversation_status: "open" | "closed";
      data_request_kind: "access" | "correction" | "erasure" | "objection";
      data_request_status: "open" | "completed" | "declined";
      day_period: "morning" | "afternoon" | "any";
      delivery_status: "pending" | "sending" | "sent" | "failed" | "skipped";
      diagnosis_status: "provisional" | "confirmed" | "ruled_out";
      document_category: "lab_report" | "imaging" | "letter" | "discharge_summary" | "other";
      document_status: "pending" | "available" | "withdrawn" | "quarantined";
      emergency_review_outcome: "justified" | "unjustified" | "needs_follow_up";
      encounter_status: "draft" | "signed" | "superseded" | "discarded";
      fhir_client_status: "pending" | "active" | "revoked";
      hospital_status: "pending" | "active" | "suspended";
      investigation_kind: "laboratory" | "imaging" | "other";
      invitation_status: "pending" | "accepted" | "revoked";
      licence_review_decision: "verified" | "rejected";
      licence_status: "pending" | "verified" | "rejected" | "expired";
      licence_verification_method:
        "registry_lookup" | "licensing_body_confirmation" | "original_document_inspected";
      medication_source: "prescription" | "clinician" | "patient";
      membership_role: "admin" | "doctor";
      membership_status: "invited" | "active" | "suspended";
      message_sender: "patient" | "clinician";
      notification_category:
        "security" | "messages" | "record" | "appointments" | "requests" | "work" | "account";
      notification_channel: "email" | "sms";
      outcome_rating: "better" | "same" | "worse" | "resolved";
      policy_action: "accepted" | "withdrawn";
      policy_kind: "terms" | "privacy" | "ai_processing" | "record_sharing";
      pre_consultation_role: "patient" | "assistant" | "notice";
      pre_consultation_status: "in_progress" | "urgent" | "report_ready" | "shared" | "abandoned";
      record_change_kind: "stopped" | "resolved" | "entered_in_error";
      record_reporter: "patient" | "clinician";
      record_resource_type:
        | "pre_consultation_report"
        | "encounter"
        | "diagnosis"
        | "prescription"
        | "investigation"
        | "document"
        | "allergy"
        | "treatment_outcome"
        | "medication";
      report_author: "ai" | "patient";
      result_interpretation: "normal" | "abnormal" | "inconclusive";
      security_alert_kind:
        | "emergency_burst_hospital"
        | "emergency_burst_patient"
        | "failed_lookups"
        | "sign_in_failures"
        | "data_request_overdue"
        | "malware_blocked"
        | "fhir_volume";
      sex_at_birth: "female" | "male" | "intersex" | "prefer_not_to_say";
      symptom_severity: "mild" | "moderate" | "severe" | "unknown";
      urgent_flag_source: "rule" | "model";
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">;

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">];

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R;
      }
      ? R
      : never
    : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I;
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I;
      }
      ? I
      : never
    : never;

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U;
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U;
      }
      ? U
      : never
    : never;

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    keyof DefaultSchema["Enums"] | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never;

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    keyof DefaultSchema["CompositeTypes"] | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never;

export const Constants = {
  graphql_public: {
    Enums: {},
  },
  public: {
    Enums: {
      access_basis: ["consent", "own_hospital", "emergency"],
      appointment_created_via: ["patient", "staff"],
      appointment_status: [
        "requested",
        "scheduled",
        "checked_in",
        "in_progress",
        "completed",
        "cancelled",
        "no_show",
      ],
      body_mark_kind: ["pain", "swelling", "rash", "injury", "other"],
      body_side: ["left", "right", "both"],
      consent_created_via: ["patient_portal", "report_share", "staff_recorded"],
      consent_purpose: ["treatment"],
      consent_scope: ["full_history", "selected"],
      consent_status: ["active", "revoked"],
      conversation_status: ["open", "closed"],
      data_request_kind: ["access", "correction", "erasure", "objection"],
      data_request_status: ["open", "completed", "declined"],
      day_period: ["morning", "afternoon", "any"],
      delivery_status: ["pending", "sending", "sent", "failed", "skipped"],
      diagnosis_status: ["provisional", "confirmed", "ruled_out"],
      document_category: ["lab_report", "imaging", "letter", "discharge_summary", "other"],
      document_status: ["pending", "available", "withdrawn", "quarantined"],
      emergency_review_outcome: ["justified", "unjustified", "needs_follow_up"],
      encounter_status: ["draft", "signed", "superseded", "discarded"],
      fhir_client_status: ["pending", "active", "revoked"],
      hospital_status: ["pending", "active", "suspended"],
      investigation_kind: ["laboratory", "imaging", "other"],
      invitation_status: ["pending", "accepted", "revoked"],
      licence_review_decision: ["verified", "rejected"],
      licence_status: ["pending", "verified", "rejected", "expired"],
      licence_verification_method: [
        "registry_lookup",
        "licensing_body_confirmation",
        "original_document_inspected",
      ],
      medication_source: ["prescription", "clinician", "patient"],
      membership_role: ["admin", "doctor"],
      membership_status: ["invited", "active", "suspended"],
      message_sender: ["patient", "clinician"],
      notification_category: [
        "security",
        "messages",
        "record",
        "appointments",
        "requests",
        "work",
        "account",
      ],
      notification_channel: ["email", "sms"],
      outcome_rating: ["better", "same", "worse", "resolved"],
      policy_action: ["accepted", "withdrawn"],
      policy_kind: ["terms", "privacy", "ai_processing", "record_sharing"],
      pre_consultation_role: ["patient", "assistant", "notice"],
      pre_consultation_status: ["in_progress", "urgent", "report_ready", "shared", "abandoned"],
      record_change_kind: ["stopped", "resolved", "entered_in_error"],
      record_reporter: ["patient", "clinician"],
      record_resource_type: [
        "pre_consultation_report",
        "encounter",
        "diagnosis",
        "prescription",
        "investigation",
        "document",
        "allergy",
        "treatment_outcome",
        "medication",
      ],
      report_author: ["ai", "patient"],
      result_interpretation: ["normal", "abnormal", "inconclusive"],
      security_alert_kind: [
        "emergency_burst_hospital",
        "emergency_burst_patient",
        "failed_lookups",
        "sign_in_failures",
        "data_request_overdue",
        "malware_blocked",
        "fhir_volume",
      ],
      sex_at_birth: ["female", "male", "intersex", "prefer_not_to_say"],
      symptom_severity: ["mild", "moderate", "severe", "unknown"],
      urgent_flag_source: ["rule", "model"],
    },
  },
} as const;
