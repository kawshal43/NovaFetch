export interface Migration {
  version: number;
  name: string;
  sql: string;
}

export const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    name: 'initial_schema',
    sql: `
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS download_jobs (
        id TEXT PRIMARY KEY,
        idempotency_key TEXT UNIQUE,
        url TEXT NOT NULL,
        normalized_url TEXT NOT NULL,
        site TEXT NOT NULL,
        source_kind TEXT NOT NULL,
        engine TEXT NOT NULL,
        engine_gid TEXT,
        title TEXT NOT NULL,
        filename TEXT NOT NULL,
        save_dir TEXT NOT NULL,
        final_path TEXT,
        temp_dir TEXT,
        category TEXT NOT NULL DEFAULT 'other',
        mime_type TEXT,
        state TEXT NOT NULL,
        progress REAL NOT NULL DEFAULT 0,
        downloaded_bytes INTEGER NOT NULL DEFAULT 0,
        total_bytes INTEGER,
        speed_bps INTEGER NOT NULL DEFAULT 0,
        eta_sec INTEGER,
        connections INTEGER NOT NULL DEFAULT 8,
        priority INTEGER NOT NULL DEFAULT 5,
        speed_limit_bps INTEGER NOT NULL DEFAULT 0,
        supports_resume INTEGER NOT NULL DEFAULT 0,
        etag TEXT,
        last_modified TEXT,
        retry_count INTEGER NOT NULL DEFAULT 0,
        max_retries INTEGER NOT NULL DEFAULT 5,
        error_code TEXT,
        error_message TEXT,
        thumbnail TEXT,
        format_id TEXT,
        audio_format_id TEXT,
        conversion_json TEXT,
        headers_json TEXT,
        expected_hash_json TEXT,
        metadata_json TEXT,
        origin TEXT NOT NULL DEFAULT 'desktop',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        completed_at TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_download_jobs_state ON download_jobs(state);
      CREATE INDEX IF NOT EXISTS idx_download_jobs_category ON download_jobs(category);
      CREATE INDEX IF NOT EXISTS idx_download_jobs_created_at ON download_jobs(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_download_jobs_normalized_url ON download_jobs(normalized_url);

      CREATE TABLE IF NOT EXISTS download_sources (
        id TEXT PRIMARY KEY,
        download_job_id TEXT NOT NULL,
        url TEXT NOT NULL,
        source_kind TEXT NOT NULL,
        mime_type TEXT,
        file_size_bytes INTEGER,
        supports_resume INTEGER NOT NULL DEFAULT 0,
        etag TEXT,
        last_modified TEXT,
        headers_json TEXT,
        analyzed_at TEXT NOT NULL,
        FOREIGN KEY (download_job_id) REFERENCES download_jobs(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_download_sources_job ON download_sources(download_job_id);

      CREATE TABLE IF NOT EXISTS media_metadata (
        id TEXT PRIMARY KEY,
        download_job_id TEXT NOT NULL UNIQUE,
        title TEXT NOT NULL,
        uploader TEXT,
        duration_sec REAL,
        thumbnail TEXT,
        is_live INTEGER NOT NULL DEFAULT 0,
        is_playlist INTEGER NOT NULL DEFAULT 0,
        formats_json TEXT,
        subtitles_json TEXT,
        audio_languages_json TEXT,
        raw_summary_json TEXT,
        created_at TEXT NOT NULL,
        FOREIGN KEY (download_job_id) REFERENCES download_jobs(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS conversion_jobs (
        id TEXT PRIMARY KEY,
        download_job_id TEXT,
        input_path TEXT NOT NULL,
        output_dir TEXT NOT NULL,
        output_path TEXT,
        preset_id TEXT,
        options_json TEXT NOT NULL,
        state TEXT NOT NULL,
        progress REAL NOT NULL DEFAULT 0,
        fps REAL NOT NULL DEFAULT 0,
        speed_ratio REAL NOT NULL DEFAULT 0,
        eta_sec INTEGER,
        encoder_used TEXT,
        hardware_accelerated INTEGER NOT NULL DEFAULT 0,
        fallback_reason TEXT,
        error_message TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        completed_at TEXT,
        FOREIGN KEY (download_job_id) REFERENCES download_jobs(id) ON DELETE SET NULL
      );

      CREATE INDEX IF NOT EXISTS idx_conversion_jobs_state ON conversion_jobs(state);
      CREATE INDEX IF NOT EXISTS idx_conversion_jobs_created_at ON conversion_jobs(created_at DESC);

      CREATE TABLE IF NOT EXISTS download_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        download_job_id TEXT NOT NULL,
        event_type TEXT NOT NULL,
        from_state TEXT,
        to_state TEXT,
        detail TEXT,
        bytes_transferred INTEGER,
        speed_bps INTEGER,
        created_at TEXT NOT NULL,
        FOREIGN KEY (download_job_id) REFERENCES download_jobs(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_download_history_job ON download_history(download_job_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS presets (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL,
        category TEXT NOT NULL,
        built_in INTEGER NOT NULL DEFAULT 0,
        options_json TEXT NOT NULL,
        honest_notice TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS engine_versions (
        name TEXT PRIMARY KEY,
        version TEXT,
        binary_path TEXT,
        sha256 TEXT,
        previous_version TEXT,
        previous_binary_path TEXT,
        capabilities_json TEXT,
        healthy INTEGER NOT NULL DEFAULT 0,
        last_verified_at TEXT,
        error_message TEXT
      );

      CREATE TABLE IF NOT EXISTS scheduled_jobs (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        action TEXT NOT NULL,
        cron_or_time TEXT NOT NULL,
        days_of_week_json TEXT NOT NULL,
        target_url TEXT,
        last_run_at TEXT,
        next_run_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS site_exclusions (
        id TEXT PRIMARY KEY,
        pattern TEXT NOT NULL UNIQUE,
        exclude_floating_button INTEGER NOT NULL DEFAULT 1,
        exclude_media_detection INTEGER NOT NULL DEFAULT 1,
        exclude_interception INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL
      );
    `,
  },
];
