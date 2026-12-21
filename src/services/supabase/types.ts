/**
 * Types générés depuis le projet Supabase GermySoftPredict (schéma public).
 * Régénérer après chaque migration : `npx supabase gen types typescript --project-id ndedvbemwwksrzvdsqzy`
 */
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type Database = {
  __InternalSupabase: {
    PostgrestVersion: "14.18";
  };
  public: {
    Tables: {
      analysis_runs: {
        Row: {
          created_at: string;
          engine_version: string | null;
          error: string | null;
          finished_at: string | null;
          id: string;
          kind: "engine" | "ai";
          match_id: string;
          /** Non lisible par les utilisateurs (droit de colonne retiré) */
          requested_by?: string | null;
          started_at: string | null;
          status: string;
        };
        Insert: {
          created_at?: string;
          engine_version?: string | null;
          error?: string | null;
          finished_at?: string | null;
          id?: string;
          match_id: string;
          requested_by?: string | null;
          started_at?: string | null;
          status?: string;
        };
        Update: Partial<Database["public"]["Tables"]["analysis_runs"]["Insert"]>;
        Relationships: [
          {
            foreignKeyName: "analysis_runs_match_id_fkey";
            columns: ["match_id"];
            isOneToOne: false;
            referencedRelation: "matches";
            referencedColumns: ["id"];
          },
        ];
      };
      ai_outputs: {
        Row: {
          id: string;
          analysis_run_id: string;
          match_id: string;
          provider: "openai" | "anthropic" | "deepseek";
          model: string;
          served_model: string | null;
          prompt_version: string;
          status: "success" | "error";
          analysis: Json | null;
          warnings: Json;
          error: string | null;
          error_kind: string | null;
          latency_ms: number | null;
          attempts: number;
          input_tokens: number | null;
          output_tokens: number | null;
          cost_usd: number | null;
          created_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      ai_calls: {
        Row: {
          id: number;
          analysis_run_id: string | null;
          match_id: string | null;
          provider: "openai" | "anthropic" | "deepseek";
          model: string;
          served_model: string | null;
          job: "analyze" | "health";
          trigger: "user" | "cron" | "admin";
          requested_by: string | null;
          attempt: number;
          status: "success" | "error";
          error_kind: string | null;
          http_status: number | null;
          latency_ms: number | null;
          input_tokens: number | null;
          output_tokens: number | null;
          cost_usd: number | null;
          error: string | null;
          created_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      consensus_outputs: {
        Row: {
          id: string;
          match_id: string;
          version: string;
          status: "published" | "insufficient";
          reason: string | null;
          sources: string[];
          probabilities: Json | null;
          disagreement_index: number | null;
          disagreement_level: string | null;
          confidence: string | null;
          payload: Json;
          signature: string;
          predictions_inserted: number;
          created_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      source_performance: {
        Row: {
          source: string;
          window_days: number;
          n_settled: number;
          log_loss: number | null;
          brier: number | null;
          n_paired: number;
          delta_log_loss: number | null;
          computed_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      app_settings: {
        Row: { key: string; value: Json; updated_at: string };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      audit_logs: {
        Row: {
          action: string;
          actor_id: string | null;
          created_at: string;
          details: Json;
          entity_id: string | null;
          entity_type: string | null;
          id: number;
        };
        Insert: {
          action: string;
          actor_id?: string | null;
          created_at?: string;
          details?: Json;
          entity_id?: string | null;
          entity_type?: string | null;
          id?: never;
        };
        Update: Partial<Database["public"]["Tables"]["audit_logs"]["Insert"]>;
        Relationships: [];
      };
      competitions: {
        Row: {
          active: boolean;
          code: string;
          country: string | null;
          created_at: string;
          id: string;
          kind: string;
          name: string;
          priority: number;
          provider_refs: Json;
          sport_id: string;
          updated_at: string;
          history_synced_at: string | null;
        };
        Insert: {
          active?: boolean;
          history_synced_at?: string | null;
          code: string;
          country?: string | null;
          created_at?: string;
          id?: string;
          kind: string;
          name: string;
          priority?: number;
          provider_refs?: Json;
          sport_id: string;
          updated_at?: string;
        };
        Update: Partial<Database["public"]["Tables"]["competitions"]["Insert"]>;
        Relationships: [
          {
            foreignKeyName: "competitions_sport_id_fkey";
            columns: ["sport_id"];
            isOneToOne: false;
            referencedRelation: "sports";
            referencedColumns: ["id"];
          },
        ];
      };
      engine_models: {
        Row: {
          id: string;
          label: string;
          family: string;
          description: string;
          kind: "built-in" | "trained";
          version: string;
          toggleable: boolean;
          enabled: boolean;
          parameters: Json;
          sort_order: number;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id: string;
          label: string;
          family: string;
          description: string;
          version: string;
          kind?: "built-in" | "trained";
          toggleable?: boolean;
          enabled?: boolean;
          parameters?: Json;
          sort_order?: number;
        };
        Update: Partial<Database["public"]["Tables"]["engine_models"]["Insert"]>;
        Relationships: [];
      };
      engine_runs: {
        Row: {
          id: string;
          competition_id: string;
          engine_version: string;
          status: "success" | "partial" | "failed" | "skipped";
          trigger: "cron" | "manual";
          requested_by: string | null;
          settings: Json;
          quality: Json;
          validation: Json;
          parameters: Json | null;
          timings: Json;
          fixtures_total: number;
          fixtures_published: number;
          predictions_inserted: number;
          error: string | null;
          created_at: string;
        };
        Insert: { competition_id: string; engine_version: string; status: "success" | "partial" | "failed" | "skipped" };
        Update: Partial<Database["public"]["Tables"]["engine_runs"]["Insert"]>;
        Relationships: [
          {
            foreignKeyName: "engine_runs_competition_id_fkey";
            columns: ["competition_id"];
            isOneToOne: false;
            referencedRelation: "competitions";
            referencedColumns: ["id"];
          },
        ];
      };
      engine_outputs: {
        Row: {
          id: string;
          match_id: string;
          engine_run_id: string;
          analysis_run_id: string | null;
          engine_version: string;
          status: "published" | "insufficient_data" | "not_validated";
          probabilities: Json | null;
          uncertainty_level: "faible" | "modérée" | "élevée" | null;
          payload: Json;
          created_at: string;
        };
        Insert: {
          match_id: string;
          engine_run_id: string;
          engine_version: string;
          status: "published" | "insufficient_data" | "not_validated";
          payload?: Json;
        };
        Update: Partial<Database["public"]["Tables"]["engine_outputs"]["Insert"]>;
        Relationships: [];
      };
      external_refs: {
        Row: { provider: string; entity_type: string; external_id: string; entity_id: string; meta: Json; created_at: string };
        Insert: { provider: string; entity_type: string; external_id: string; entity_id: string; meta?: Json; created_at?: string };
        Update: Partial<Database["public"]["Tables"]["external_refs"]["Insert"]>;
        Relationships: [];
      };
      match_context: {
        Row: { match_id: string; injuries: Json | null; lineups: Json | null; source: string; fetched_at: string };
        Insert: { match_id: string; injuries?: Json | null; lineups?: Json | null; source: string; fetched_at?: string };
        Update: Partial<Database["public"]["Tables"]["match_context"]["Insert"]>;
        Relationships: [
          {
            foreignKeyName: "match_context_match_id_fkey";
            columns: ["match_id"];
            isOneToOne: true;
            referencedRelation: "matches";
            referencedColumns: ["id"];
          },
        ];
      };
      standings: {
        Row: {
          competition_id: string;
          season: string;
          team_id: string;
          group_name: string;
          position: number | null;
          played: number | null;
          won: number | null;
          drawn: number | null;
          lost: number | null;
          goals_for: number | null;
          goals_against: number | null;
          points: number | null;
          form: string | null;
          source: string;
          updated_at: string;
        };
        Insert: {
          competition_id: string;
          season: string;
          team_id: string;
          group_name?: string;
          position?: number | null;
          played?: number | null;
          won?: number | null;
          drawn?: number | null;
          lost?: number | null;
          goals_for?: number | null;
          goals_against?: number | null;
          points?: number | null;
          form?: string | null;
          source: string;
          updated_at?: string;
        };
        Update: Partial<Database["public"]["Tables"]["standings"]["Insert"]>;
        Relationships: [
          {
            foreignKeyName: "standings_competition_id_fkey";
            columns: ["competition_id"];
            isOneToOne: false;
            referencedRelation: "competitions";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "standings_team_id_fkey";
            columns: ["team_id"];
            isOneToOne: false;
            referencedRelation: "teams";
            referencedColumns: ["id"];
          },
        ];
      };
      match_notes: {
        Row: {
          body: string;
          match_id: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          body: string;
          match_id: string;
          updated_at?: string;
          user_id?: string;
        };
        Update: Partial<Database["public"]["Tables"]["match_notes"]["Insert"]>;
        Relationships: [];
      };
      odds_alerts: {
        Row: {
          active: boolean;
          created_at: string;
          direction: string;
          id: string;
          market: string;
          match_id: string;
          selection: string;
          threshold: number;
          triggered_at: string | null;
          triggered_odds: number | null;
          user_id: string;
        };
        Insert: {
          active?: boolean;
          created_at?: string;
          direction: string;
          id?: string;
          market?: string;
          match_id: string;
          selection: string;
          threshold: number;
          triggered_at?: string | null;
          triggered_odds?: number | null;
          user_id?: string;
        };
        Update: Partial<Database["public"]["Tables"]["odds_alerts"]["Insert"]>;
        Relationships: [];
      };
      bets_journal: {
        Row: {
          created_at: string;
          id: string;
          market: string;
          match_id: string;
          note: string | null;
          odds: number;
          selection: string;
          stake: number;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          id?: string;
          market: string;
          match_id: string;
          note?: string | null;
          odds: number;
          selection: string;
          stake: number;
          user_id?: string;
        };
        Update: Partial<Database["public"]["Tables"]["bets_journal"]["Insert"]>;
        Relationships: [];
      };
      favorites: {
        Row: {
          created_at: string;
          entity_id: string;
          entity_type: string;
          id: string;
          label: string | null;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          entity_id: string;
          entity_type: string;
          id?: string;
          label?: string | null;
          user_id: string;
        };
        Update: Partial<Database["public"]["Tables"]["favorites"]["Insert"]>;
        Relationships: [];
      };
      value_signals: {
        Row: {
          active: boolean;
          bookmaker: string;
          data_quality: number | null;
          engine_output_id: string;
          expected_value: number;
          first_bookmaker: string;
          first_detected_at: string;
          first_expected_value: number;
          first_market_probability: number | null;
          first_odds: number;
          flags: string[];
          id: number;
          label: string;
          last_seen_at: string;
          market: string;
          market_probability: number | null;
          match_id: string;
          model_probability: number;
          odds: number;
          peak_expected_value: number;
          selection: string;
          uncertainty_level: string | null;
          result: "won" | "lost" | "void" | "unsettled" | null;
          closing_odds: number | null;
          closing_market_probability: number | null;
          settled_at: string | null;
          settlement_note: string | null;
        };
        Insert: never;
        Update: never;
        Relationships: [
          {
            foreignKeyName: "value_signals_match_id_fkey";
            columns: ["match_id"];
            isOneToOne: false;
            referencedRelation: "matches";
            referencedColumns: ["id"];
          },
        ];
      };
      saved_combinations: {
        Row: {
          created_at: string;
          id: string;
          legs: Json;
          name: string;
          snapshot: Json;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          id?: string;
          legs: Json;
          name: string;
          snapshot?: Json;
          user_id: string;
        };
        Update: Partial<Database["public"]["Tables"]["saved_combinations"]["Insert"]>;
        Relationships: [];
      };
      markets: {
        Row: {
          active: boolean;
          category: string;
          code: string;
          name: string;
          selections: string[];
          sort_order: number;
          sport_id: string;
        };
        Insert: {
          active?: boolean;
          category: string;
          code: string;
          name: string;
          selections: string[];
          sort_order?: number;
          sport_id: string;
        };
        Update: Partial<Database["public"]["Tables"]["markets"]["Insert"]>;
        Relationships: [
          {
            foreignKeyName: "markets_sport_id_fkey";
            columns: ["sport_id"];
            isOneToOne: false;
            referencedRelation: "sports";
            referencedColumns: ["id"];
          },
        ];
      };
      match_stats: {
        Row: {
          fetched_at: string;
          match_id: string;
          source: string;
          stats: Json;
        };
        Insert: {
          fetched_at?: string;
          match_id: string;
          source: string;
          stats: Json;
        };
        Update: Partial<Database["public"]["Tables"]["match_stats"]["Insert"]>;
        Relationships: [
          {
            foreignKeyName: "match_stats_match_id_fkey";
            columns: ["match_id"];
            isOneToOne: true;
            referencedRelation: "matches";
            referencedColumns: ["id"];
          },
        ];
      };
      matches: {
        Row: {
          away_score: number | null;
          away_team_id: string;
          competition_id: string;
          created_at: string;
          data_quality: Json;
          home_score: number | null;
          home_team_id: string;
          ht_away_score: number | null;
          ht_home_score: number | null;
          id: string;
          kickoff_at: string;
          last_synced_at: string | null;
          live_minute: number | null;
          live_phase: string | null;
          live_updated_at: string | null;
          decided_in: "regular" | "extra_time" | "penalties" | null;
          regular_home_score: number | null;
          regular_away_score: number | null;
          provider_refs: Json;
          round: string | null;
          season: string | null;
          sport_id: string;
          status: Database["public"]["Enums"]["match_status"];
          updated_at: string;
          venue: string | null;
        };
        Insert: {
          away_score?: number | null;
          away_team_id: string;
          competition_id: string;
          created_at?: string;
          data_quality?: Json;
          home_score?: number | null;
          home_team_id: string;
          ht_away_score?: number | null;
          ht_home_score?: number | null;
          id?: string;
          kickoff_at: string;
          last_synced_at?: string | null;
          provider_refs?: Json;
          round?: string | null;
          season?: string | null;
          sport_id: string;
          status?: Database["public"]["Enums"]["match_status"];
          updated_at?: string;
          venue?: string | null;
        };
        Update: Partial<Database["public"]["Tables"]["matches"]["Insert"]>;
        Relationships: [
          {
            foreignKeyName: "matches_away_team_id_fkey";
            columns: ["away_team_id"];
            isOneToOne: false;
            referencedRelation: "teams";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "matches_competition_id_fkey";
            columns: ["competition_id"];
            isOneToOne: false;
            referencedRelation: "competitions";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "matches_home_team_id_fkey";
            columns: ["home_team_id"];
            isOneToOne: false;
            referencedRelation: "teams";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "matches_sport_id_fkey";
            columns: ["sport_id"];
            isOneToOne: false;
            referencedRelation: "sports";
            referencedColumns: ["id"];
          },
        ];
      };
      model_estimates: {
        Row: {
          analysis_run_id: string;
          analyzed_at: string;
          cost_usd: number | null;
          data_used: Json;
          favorable_factors: Json;
          id: string;
          justification: string | null;
          latency_ms: number | null;
          market: string;
          match_id: string;
          model: string;
          model_version: string | null;
          probability: number;
          selection: string;
          source: string;
          uncertainties: Json;
          unfavorable_factors: Json;
        };
        Insert: {
          analysis_run_id: string;
          analyzed_at?: string;
          cost_usd?: number | null;
          data_used?: Json;
          favorable_factors?: Json;
          id?: string;
          justification?: string | null;
          latency_ms?: number | null;
          market: string;
          match_id: string;
          model: string;
          model_version?: string | null;
          probability: number;
          selection: string;
          source: string;
          uncertainties?: Json;
          unfavorable_factors?: Json;
        };
        Update: Partial<Database["public"]["Tables"]["model_estimates"]["Insert"]>;
        Relationships: [
          {
            foreignKeyName: "model_estimates_analysis_run_id_fkey";
            columns: ["analysis_run_id"];
            isOneToOne: false;
            referencedRelation: "analysis_runs";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "model_estimates_market_fkey";
            columns: ["market"];
            isOneToOne: false;
            referencedRelation: "markets";
            referencedColumns: ["code"];
          },
          {
            foreignKeyName: "model_estimates_match_id_fkey";
            columns: ["match_id"];
            isOneToOne: false;
            referencedRelation: "matches";
            referencedColumns: ["id"];
          },
        ];
      };
      notifications: {
        Row: {
          body: string;
          created_at: string;
          id: string;
          kind: Database["public"]["Enums"]["notification_kind"];
          link: string | null;
          read_at: string | null;
          title: string;
          user_id: string;
          dedup_key: string | null;
          email_status: string | null;
          emailed_at: string | null;
          email_error: string | null;
        };
        Insert: {
          body?: string;
          created_at?: string;
          id?: string;
          kind: Database["public"]["Enums"]["notification_kind"];
          link?: string | null;
          read_at?: string | null;
          title: string;
          user_id: string;
        };
        Update: Partial<Database["public"]["Tables"]["notifications"]["Insert"]>;
        Relationships: [];
      };
      odds_snapshots: {
        Row: {
          bookmaker: string;
          id: number;
          is_closing: boolean;
          is_opening: boolean;
          line: number | null;
          market: string;
          match_id: string;
          observed_at: string;
          odds: number;
          selection: string;
          source: string;
        };
        Insert: {
          bookmaker: string;
          id?: never;
          is_closing?: boolean;
          is_opening?: boolean;
          line?: number | null;
          market: string;
          match_id: string;
          observed_at: string;
          odds: number;
          selection: string;
          source: string;
        };
        Update: Partial<Database["public"]["Tables"]["odds_snapshots"]["Insert"]>;
        Relationships: [
          {
            foreignKeyName: "odds_snapshots_market_fkey";
            columns: ["market"];
            isOneToOne: false;
            referencedRelation: "markets";
            referencedColumns: ["code"];
          },
          {
            foreignKeyName: "odds_snapshots_match_id_fkey";
            columns: ["match_id"];
            isOneToOne: false;
            referencedRelation: "matches";
            referencedColumns: ["id"];
          },
        ];
      };
      payment_orders: {
        Row: {
          id: string;
          reference: string;
          user_id: string | null;
          plan_id: Database["public"]["Enums"]["plan_tier"];
          months: number;
          unit_price_xof: number;
          amount_xof: number;
          currency: string;
          provider: "cinetpay" | "paystack";
          status: "created" | "pending" | "paid" | "failed" | "cancelled" | "expired" | "refunded";
          checkout_url: string | null;
          provider_tx: string | null;
          payment_method: string | null;
          failure_reason: string | null;
          quote: Json;
          period_start: string | null;
          period_end: string | null;
          subscription_id: string | null;
          buyer_email: string | null;
          buyer_name: string | null;
          created_at: string;
          updated_at: string;
          last_checked_at: string | null;
          paid_at: string | null;
          refunded_at: string | null;
          refund_note: string | null;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      payment_events: {
        Row: {
          id: number;
          order_id: string;
          source: string;
          outcome: string;
          amount_xof: number | null;
          currency: string | null;
          detail: Json;
          created_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      receipts: {
        Row: {
          id: string;
          number: string;
          order_id: string;
          user_id: string | null;
          issued_at: string;
          seller: Json;
          buyer: Json;
          lines: Json;
          total_xof: number;
          currency: string;
          provider: string;
          payment_method: string | null;
          provider_tx: string | null;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      usage_minutes: {
        Row: { user_id: string; day: string; minutes: number; last_beat_at: string | null };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      plan_prices: {
        Row: {
          months: number;
          plan_id: Database["public"]["Enums"]["plan_tier"];
          price_xof: number;
          updated_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      promotions: {
        Row: {
          created_at: string;
          created_by: string | null;
          ends_at: string;
          id: string;
          label: string;
          months: number | null;
          percent: number;
          plan_id: Database["public"]["Enums"]["plan_tier"] | null;
          starts_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      plans: {
        Row: {
          active: boolean;
          description: string;
          features: Json;
          id: Database["public"]["Enums"]["plan_tier"];
          monthly_price_xof: number | null;
          name: string;
          quotas: Json;
          rank: number;
          updated_at: string;
        };
        Insert: {
          active?: boolean;
          description: string;
          features?: Json;
          id: Database["public"]["Enums"]["plan_tier"];
          monthly_price_xof?: number | null;
          name: string;
          quotas: Json;
          rank: number;
          updated_at?: string;
        };
        Update: Partial<Database["public"]["Tables"]["plans"]["Insert"]>;
        Relationships: [];
      };
      predictions: {
        Row: {
          analysis_run_id: string | null;
          bookmaker: string | null;
          closing_odds: number | null;
          closing_market_probability: number | null;
          kind: "engine" | "consensus";
          consensus: Json;
          created_at: string;
          data_quality_score: number | null;
          engine_version: string;
          expected_value: number | null;
          id: string;
          inputs_snapshot: Json;
          market: string;
          market_probability: number | null;
          match_id: string;
          models_used: string[];
          odds_observed: number | null;
          probability: number;
          selection: string;
          settled_at: string | null;
          settlement_note: string | null;
          status: Database["public"]["Enums"]["prediction_status"];
        };
        Insert: {
          analysis_run_id?: string | null;
          bookmaker?: string | null;
          closing_odds?: number | null;
          consensus?: Json;
          created_at?: string;
          data_quality_score?: number | null;
          engine_version: string;
          expected_value?: number | null;
          id?: string;
          inputs_snapshot?: Json;
          market: string;
          market_probability?: number | null;
          match_id: string;
          models_used: string[];
          odds_observed?: number | null;
          probability: number;
          selection: string;
          settled_at?: string | null;
          settlement_note?: string | null;
          status?: Database["public"]["Enums"]["prediction_status"];
        };
        Update: Partial<Database["public"]["Tables"]["predictions"]["Insert"]>;
        Relationships: [
          {
            foreignKeyName: "predictions_analysis_run_id_fkey";
            columns: ["analysis_run_id"];
            isOneToOne: false;
            referencedRelation: "analysis_runs";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "predictions_market_fkey";
            columns: ["market"];
            isOneToOne: false;
            referencedRelation: "markets";
            referencedColumns: ["code"];
          },
          {
            foreignKeyName: "predictions_match_id_fkey";
            columns: ["match_id"];
            isOneToOne: false;
            referencedRelation: "matches";
            referencedColumns: ["id"];
          },
        ];
      };
      profiles: {
        Row: {
          age_confirmed_at: string | null;
          country: string | null;
          created_at: string;
          display_name: string | null;
          email: string | null;
          id: string;
          locale: string;
          notification_prefs: Json;
          suspended_at: string | null;
          suspended_reason: string | null;
          terms_accepted_at: string | null;
          timezone: string;
          updated_at: string;
        };
        Insert: {
          age_confirmed_at?: string | null;
          country?: string | null;
          created_at?: string;
          display_name?: string | null;
          email?: string | null;
          id: string;
          locale?: string;
          notification_prefs?: Json;
          terms_accepted_at?: string | null;
          timezone?: string;
          updated_at?: string;
        };
        Update: Partial<Database["public"]["Tables"]["profiles"]["Insert"]>;
        Relationships: [];
      };
      provider_status: {
        Row: {
          enabled: boolean;
          id: string;
          kind: string;
          last_checked_at: string | null;
          last_error: string | null;
          last_latency_ms: number | null;
          message: string | null;
          model: string | null;
          name: string;
          role: string;
          settings: Json;
          state: Database["public"]["Enums"]["provider_state"];
          updated_at: string;
        };
        Insert: {
          enabled?: boolean;
          id: string;
          kind: string;
          last_checked_at?: string | null;
          last_error?: string | null;
          last_latency_ms?: number | null;
          message?: string | null;
          model?: string | null;
          name: string;
          role: string;
          settings?: Json;
          state?: Database["public"]["Enums"]["provider_state"];
          updated_at?: string;
        };
        Update: Partial<Database["public"]["Tables"]["provider_status"]["Insert"]>;
        Relationships: [];
      };
      responsible_gaming: {
        Row: {
          daily_session_limit_minutes: number | null;
          pending_daily_limit_minutes: number | null;
          pending_effective_at: string | null;
          reality_check_minutes: number | null;
          self_excluded_until: string | null;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          daily_session_limit_minutes?: number | null;
          reality_check_minutes?: number | null;
          self_excluded_until?: string | null;
          updated_at?: string;
          user_id: string;
        };
        Update: Partial<Database["public"]["Tables"]["responsible_gaming"]["Insert"]>;
        Relationships: [];
      };
      sports: {
        Row: {
          active: boolean;
          id: string;
          name: string;
          sort_order: number;
        };
        Insert: {
          active?: boolean;
          id: string;
          name: string;
          sort_order?: number;
        };
        Update: Partial<Database["public"]["Tables"]["sports"]["Insert"]>;
        Relationships: [];
      };
      subscriptions: {
        Row: {
          created_at: string;
          current_period_end: string | null;
          current_period_start: string;
          id: string;
          plan_id: Database["public"]["Enums"]["plan_tier"];
          provider: string | null;
          provider_ref: string | null;
          status: Database["public"]["Enums"]["subscription_status"];
          updated_at: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          current_period_end?: string | null;
          current_period_start?: string;
          id?: string;
          plan_id: Database["public"]["Enums"]["plan_tier"];
          provider?: string | null;
          provider_ref?: string | null;
          status?: Database["public"]["Enums"]["subscription_status"];
          updated_at?: string;
          user_id: string;
        };
        Update: Partial<Database["public"]["Tables"]["subscriptions"]["Insert"]>;
        Relationships: [
          {
            foreignKeyName: "subscriptions_plan_id_fkey";
            columns: ["plan_id"];
            isOneToOne: false;
            referencedRelation: "plans";
            referencedColumns: ["id"];
          },
        ];
      };
      sync_runs: {
        Row: {
          error: string | null;
          finished_at: string | null;
          id: number;
          items_processed: number;
          job: string;
          provider_id: string;
          started_at: string;
          status: string;
        };
        Insert: {
          error?: string | null;
          finished_at?: string | null;
          id?: never;
          items_processed?: number;
          job: string;
          provider_id: string;
          started_at?: string;
          status: string;
        };
        Update: Partial<Database["public"]["Tables"]["sync_runs"]["Insert"]>;
        Relationships: [
          {
            foreignKeyName: "sync_runs_provider_id_fkey";
            columns: ["provider_id"];
            isOneToOne: false;
            referencedRelation: "provider_status";
            referencedColumns: ["id"];
          },
        ];
      };
      teams: {
        Row: {
          country: string | null;
          created_at: string;
          id: string;
          logo_url: string | null;
          name: string;
          provider_refs: Json;
          short_name: string | null;
          sport_id: string;
          updated_at: string;
        };
        Insert: {
          country?: string | null;
          created_at?: string;
          id?: string;
          logo_url?: string | null;
          name: string;
          provider_refs?: Json;
          short_name?: string | null;
          sport_id: string;
          updated_at?: string;
        };
        Update: Partial<Database["public"]["Tables"]["teams"]["Insert"]>;
        Relationships: [
          {
            foreignKeyName: "teams_sport_id_fkey";
            columns: ["sport_id"];
            isOneToOne: false;
            referencedRelation: "sports";
            referencedColumns: ["id"];
          },
        ];
      };
      usage_counters: {
        Row: {
          metric: string;
          period_start: string;
          used: number;
          user_id: string;
        };
        Insert: {
          metric: string;
          period_start: string;
          used?: number;
          user_id: string;
        };
        Update: Partial<Database["public"]["Tables"]["usage_counters"]["Insert"]>;
        Relationships: [];
      };
      user_roles: {
        Row: {
          granted_at: string;
          granted_by: string | null;
          role: Database["public"]["Enums"]["staff_role"];
          user_id: string;
        };
        Insert: {
          granted_at?: string;
          granted_by?: string | null;
          role: Database["public"]["Enums"]["staff_role"];
          user_id: string;
        };
        Update: Partial<Database["public"]["Tables"]["user_roles"]["Insert"]>;
        Relationships: [];
      };
    };
    Views: {
      latest_consensus: {
        Row: Database["public"]["Tables"]["consensus_outputs"]["Row"];
        Relationships: [];
      };
      latest_engine_outputs: {
        Row: Database["public"]["Tables"]["engine_outputs"]["Row"];
        Relationships: [];
      };
    };
    Functions: {
      admin_set_active_sports_provider: { Args: { _provider: string | null }; Returns: undefined };
      admin_set_competition_ref: { Args: { _competition_id: string; _provider: string; _external_id: string }; Returns: undefined };
      admin_set_provider_enabled: { Args: { _provider: string; _enabled: boolean }; Returns: undefined };
      admin_set_engine_settings: { Args: { _settings: Json }; Returns: Json };
      admin_set_engine_model: { Args: { _id: string; _enabled: boolean }; Returns: undefined };
      admin_set_ai_provider: { Args: { _provider: string; _model: string; _settings: Json }; Returns: Json };
      admin_set_ai_settings: { Args: { _settings: Json }; Returns: Json };
      admin_set_consensus_settings: { Args: { _settings: Json }; Returns: Json };
      admin_recompute_consensus: { Args: Record<string, never>; Returns: Json };
      admin_set_plan: {
        Args: { _period_end?: string; _plan: Database["public"]["Enums"]["plan_tier"]; _target: string };
        Returns: undefined;
      };
      admin_set_staff_role: {
        Args: { _grant: boolean; _role: Database["public"]["Enums"]["staff_role"]; _target: string };
        Returns: undefined;
      };
      consume_quota: {
        Args: { _amount?: number; _metric: string };
        Returns: Json;
      };
      get_my_account: { Args: never; Returns: Json };
      save_combination: { Args: { _name: string; _legs: Json; _snapshot?: Json }; Returns: string };
      admin_set_alert_settings: { Args: { _settings: Json }; Returns: Json };
      admin_set_live_settings: { Args: { _settings: Json }; Returns: Json };
      admin_set_email_settings: { Args: { _settings: Json }; Returns: Json };
      admin_recompute_value_bets: { Args: Record<string, never>; Returns: Json };
      admin_alerts_overview: { Args: Record<string, never>; Returns: Json };
      get_performance: { Args: { _market?: string; _days?: number | null; _competition?: string | null }; Returns: Json };
      admin_settlement_overview: { Args: Record<string, never>; Returns: Json };
      admin_settle_now: { Args: Record<string, never>; Returns: Json };
      get_public_settings: { Args: Record<string, never>; Returns: Json };
      get_public_promotions: { Args: Record<string, never>; Returns: Json };
      get_sync_freshness: { Args: Record<string, never>; Returns: Json };
      get_bet_journal: { Args: Record<string, never>; Returns: Json };
      get_odds_alerts: { Args: Record<string, never>; Returns: Json };
      payment_quote: { Args: { _plan: Database["public"]["Enums"]["plan_tier"]; _months: number }; Returns: Json };
      rg_set_limits: { Args: { _reality: number | null; _daily: number | null }; Returns: Json };
      rg_cancel_pending: { Args: Record<string, never>; Returns: Json };
      rg_heartbeat: { Args: Record<string, never>; Returns: Json };
      admin_set_billing_settings: { Args: { _settings: Json }; Returns: Json };
      admin_set_legal_settings: { Args: { _settings: Json }; Returns: Json };
      admin_set_rg_settings: { Args: { _settings: Json }; Returns: Json };
      admin_update_plan: { Args: { _plan: Database["public"]["Enums"]["plan_tier"]; _patch: Json }; Returns: Json };
      admin_set_suspension: { Args: { _target: string; _suspend: boolean; _reason?: string | null }; Returns: undefined };
      admin_billing_overview: { Args: { _days?: number }; Returns: Json };
      admin_payment_refund: { Args: { _order: string; _note: string }; Returns: Json };
      admin_user_detail: { Args: { _target: string }; Returns: Json };
      admin_set_plan_prices: { Args: { _plan: Database["public"]["Enums"]["plan_tier"]; _prices: Json }; Returns: Json };
      admin_create_promotion: {
        Args: {
          _plan: Database["public"]["Enums"]["plan_tier"] | null;
          _months: number | null;
          _percent: number;
          _label: string;
          _starts: string;
          _ends: string;
        };
        Returns: string;
      };
      admin_end_promotion: { Args: { _id: string }; Returns: undefined };
      admin_list_promotions: { Args: Record<string, never>; Returns: Json };
    };
    Enums: {
      match_status: "scheduled" | "live" | "finished" | "postponed" | "cancelled" | "abandoned";
      notification_kind: "odds" | "analysis" | "system" | "account" | "match";
      plan_tier: "free" | "starter" | "premium" | "expert";
      prediction_status: "pending" | "won" | "lost" | "void" | "unsettled";
      provider_state: "connected" | "unavailable" | "error" | "missing_config" | "disabled";
      staff_role: "admin" | "support";
      subscription_status: "active" | "trialing" | "past_due" | "canceled" | "expired";
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type PublicSchema = Database["public"];
export type Tables<T extends keyof PublicSchema["Tables"]> = PublicSchema["Tables"][T]["Row"];
export type TablesInsert<T extends keyof PublicSchema["Tables"]> = PublicSchema["Tables"][T]["Insert"];
export type Enums<T extends keyof PublicSchema["Enums"]> = PublicSchema["Enums"][T];
