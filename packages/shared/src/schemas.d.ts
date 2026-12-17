import { z } from 'zod';
export declare const DownloadStateSchema: z.ZodEnum<{
    created: "created";
    analyzing: "analyzing";
    awaiting_config: "awaiting_config";
    queued: "queued";
    connecting: "connecting";
    downloading: "downloading";
    pausing: "pausing";
    paused: "paused";
    retrying: "retrying";
    merging: "merging";
    converting: "converting";
    verifying: "verifying";
    completed: "completed";
    failed: "failed";
    cancelled: "cancelled";
    interrupted: "interrupted";
    unsupported: "unsupported";
}>;
export declare const ConversionStateSchema: z.ZodEnum<{
    queued: "queued";
    converting: "converting";
    verifying: "verifying";
    completed: "completed";
    failed: "failed";
    cancelled: "cancelled";
    probing: "probing";
}>;
export declare const OutputFormatSchema: z.ZodEnum<{
    mp4: "mp4";
    mkv: "mkv";
    mov: "mov";
    webm: "webm";
    avi: "avi";
    m4v: "m4v";
    mxf: "mxf";
    ts: "ts";
    mp3: "mp3";
    wav: "wav";
    aac: "aac";
    m4a: "m4a";
    flac: "flac";
    ogg: "ogg";
    opus: "opus";
    aiff: "aiff";
}>;
export declare const VideoCodecSchema: z.ZodEnum<{
    copy: "copy";
    h264: "h264";
    hevc: "hevc";
    av1: "av1";
    vp8: "vp8";
    vp9: "vp9";
    mpeg2: "mpeg2";
    prores: "prores";
    dnxhd: "dnxhd";
    dnxhr: "dnxhr";
}>;
export declare const AudioCodecSchema: z.ZodEnum<{
    mp3: "mp3";
    aac: "aac";
    flac: "flac";
    opus: "opus";
    copy: "copy";
    vorbis: "vorbis";
    pcm_s16le: "pcm_s16le";
    pcm_s24le: "pcm_s24le";
    pcm_s24be: "pcm_s24be";
}>;
export declare const ConversionOptionsSchema: z.ZodObject<{
    mode: z.ZodDefault<z.ZodEnum<{
        original: "original";
        smart: "smart";
        custom: "custom";
    }>>;
    presetId: z.ZodOptional<z.ZodString>;
    outputFormat: z.ZodDefault<z.ZodEnum<{
        mp4: "mp4";
        mkv: "mkv";
        mov: "mov";
        webm: "webm";
        avi: "avi";
        m4v: "m4v";
        mxf: "mxf";
        ts: "ts";
        mp3: "mp3";
        wav: "wav";
        aac: "aac";
        m4a: "m4a";
        flac: "flac";
        ogg: "ogg";
        opus: "opus";
        aiff: "aiff";
    }>>;
    audioOnly: z.ZodOptional<z.ZodBoolean>;
    videoCodec: z.ZodOptional<z.ZodEnum<{
        copy: "copy";
        h264: "h264";
        hevc: "hevc";
        av1: "av1";
        vp8: "vp8";
        vp9: "vp9";
        mpeg2: "mpeg2";
        prores: "prores";
        dnxhd: "dnxhd";
        dnxhr: "dnxhr";
    }>>;
    audioCodec: z.ZodOptional<z.ZodEnum<{
        mp3: "mp3";
        aac: "aac";
        flac: "flac";
        opus: "opus";
        copy: "copy";
        vorbis: "vorbis";
        pcm_s16le: "pcm_s16le";
        pcm_s24le: "pcm_s24le";
        pcm_s24be: "pcm_s24be";
    }>>;
    resolution: z.ZodOptional<z.ZodString>;
    aspectRatio: z.ZodOptional<z.ZodString>;
    fps: z.ZodOptional<z.ZodUnion<readonly [z.ZodNumber, z.ZodLiteral<"original">]>>;
    constantFrameRate: z.ZodOptional<z.ZodBoolean>;
    videoBitrateKbps: z.ZodOptional<z.ZodNumber>;
    crf: z.ZodOptional<z.ZodNumber>;
    audioBitrateKbps: z.ZodOptional<z.ZodNumber>;
    sampleRate: z.ZodOptional<z.ZodNumber>;
    channels: z.ZodOptional<z.ZodNumber>;
    bitDepth: z.ZodOptional<z.ZodUnion<readonly [z.ZodLiteral<16>, z.ZodLiteral<24>]>>;
    encoderPreset: z.ZodOptional<z.ZodString>;
    proresProfile: z.ZodOptional<z.ZodEnum<{
        proxy: "proxy";
        lt: "lt";
        standard: "standard";
        hq: "hq";
    }>>;
    dnxhdProfile: z.ZodOptional<z.ZodString>;
    mxfBroadcastProfile: z.ZodOptional<z.ZodEnum<{
        xdcamhd422: "xdcamhd422";
        dnxhd_1080p25: "dnxhd_1080p25";
        dnxhd_1080p2997: "dnxhd_1080p2997";
    }>>;
    fastStart: z.ZodOptional<z.ZodBoolean>;
    hardwareAccel: z.ZodDefault<z.ZodEnum<{
        auto: "auto";
        hardware: "hardware";
        software: "software";
    }>>;
    allowCpuFallback: z.ZodDefault<z.ZodBoolean>;
    audioLanguage: z.ZodOptional<z.ZodString>;
    subtitleMode: z.ZodOptional<z.ZodEnum<{
        none: "none";
        embed: "embed";
        sidecar: "sidecar";
    }>>;
    subtitleLanguage: z.ZodOptional<z.ZodString>;
    keepOriginal: z.ZodDefault<z.ZodBoolean>;
    outputDir: z.ZodOptional<z.ZodString>;
    outputFilename: z.ZodOptional<z.ZodString>;
}, z.core.$strip>;
export declare const EnqueueDownloadRequestSchema: z.ZodObject<{
    url: z.ZodString;
    title: z.ZodOptional<z.ZodString>;
    filename: z.ZodOptional<z.ZodString>;
    saveDir: z.ZodOptional<z.ZodString>;
    category: z.ZodOptional<z.ZodEnum<{
        videos: "videos";
        audio: "audio";
        documents: "documents";
        images: "images";
        archives: "archives";
        applications: "applications";
        torrents: "torrents";
        other: "other";
    }>>;
    engine: z.ZodDefault<z.ZodEnum<{
        auto: "auto";
        aria2: "aria2";
        "yt-dlp": "yt-dlp";
    }>>;
    connections: z.ZodOptional<z.ZodNumber>;
    priority: z.ZodDefault<z.ZodNumber>;
    speedLimitBps: z.ZodOptional<z.ZodNumber>;
    startImmediately: z.ZodDefault<z.ZodBoolean>;
    formatId: z.ZodOptional<z.ZodString>;
    audioFormatId: z.ZodOptional<z.ZodString>;
    audioOnly: z.ZodOptional<z.ZodBoolean>;
    subtitleLanguages: z.ZodOptional<z.ZodArray<z.ZodString>>;
    conversion: z.ZodOptional<z.ZodObject<{
        mode: z.ZodDefault<z.ZodEnum<{
            original: "original";
            smart: "smart";
            custom: "custom";
        }>>;
        presetId: z.ZodOptional<z.ZodString>;
        outputFormat: z.ZodDefault<z.ZodEnum<{
            mp4: "mp4";
            mkv: "mkv";
            mov: "mov";
            webm: "webm";
            avi: "avi";
            m4v: "m4v";
            mxf: "mxf";
            ts: "ts";
            mp3: "mp3";
            wav: "wav";
            aac: "aac";
            m4a: "m4a";
            flac: "flac";
            ogg: "ogg";
            opus: "opus";
            aiff: "aiff";
        }>>;
        audioOnly: z.ZodOptional<z.ZodBoolean>;
        videoCodec: z.ZodOptional<z.ZodEnum<{
            copy: "copy";
            h264: "h264";
            hevc: "hevc";
            av1: "av1";
            vp8: "vp8";
            vp9: "vp9";
            mpeg2: "mpeg2";
            prores: "prores";
            dnxhd: "dnxhd";
            dnxhr: "dnxhr";
        }>>;
        audioCodec: z.ZodOptional<z.ZodEnum<{
            mp3: "mp3";
            aac: "aac";
            flac: "flac";
            opus: "opus";
            copy: "copy";
            vorbis: "vorbis";
            pcm_s16le: "pcm_s16le";
            pcm_s24le: "pcm_s24le";
            pcm_s24be: "pcm_s24be";
        }>>;
        resolution: z.ZodOptional<z.ZodString>;
        aspectRatio: z.ZodOptional<z.ZodString>;
        fps: z.ZodOptional<z.ZodUnion<readonly [z.ZodNumber, z.ZodLiteral<"original">]>>;
        constantFrameRate: z.ZodOptional<z.ZodBoolean>;
        videoBitrateKbps: z.ZodOptional<z.ZodNumber>;
        crf: z.ZodOptional<z.ZodNumber>;
        audioBitrateKbps: z.ZodOptional<z.ZodNumber>;
        sampleRate: z.ZodOptional<z.ZodNumber>;
        channels: z.ZodOptional<z.ZodNumber>;
        bitDepth: z.ZodOptional<z.ZodUnion<readonly [z.ZodLiteral<16>, z.ZodLiteral<24>]>>;
        encoderPreset: z.ZodOptional<z.ZodString>;
        proresProfile: z.ZodOptional<z.ZodEnum<{
            proxy: "proxy";
            lt: "lt";
            standard: "standard";
            hq: "hq";
        }>>;
        dnxhdProfile: z.ZodOptional<z.ZodString>;
        mxfBroadcastProfile: z.ZodOptional<z.ZodEnum<{
            xdcamhd422: "xdcamhd422";
            dnxhd_1080p25: "dnxhd_1080p25";
            dnxhd_1080p2997: "dnxhd_1080p2997";
        }>>;
        fastStart: z.ZodOptional<z.ZodBoolean>;
        hardwareAccel: z.ZodDefault<z.ZodEnum<{
            auto: "auto";
            hardware: "hardware";
            software: "software";
        }>>;
        allowCpuFallback: z.ZodDefault<z.ZodBoolean>;
        audioLanguage: z.ZodOptional<z.ZodString>;
        subtitleMode: z.ZodOptional<z.ZodEnum<{
            none: "none";
            embed: "embed";
            sidecar: "sidecar";
        }>>;
        subtitleLanguage: z.ZodOptional<z.ZodString>;
        keepOriginal: z.ZodDefault<z.ZodBoolean>;
        outputDir: z.ZodOptional<z.ZodString>;
        outputFilename: z.ZodOptional<z.ZodString>;
    }, z.core.$strip>>;
    expectedHash: z.ZodOptional<z.ZodObject<{
        algorithm: z.ZodEnum<{
            sha256: "sha256";
            md5: "md5";
            sha1: "sha1";
        }>;
        value: z.ZodString;
    }, z.core.$strip>>;
    headers: z.ZodOptional<z.ZodObject<{
        referer: z.ZodOptional<z.ZodString>;
        userAgent: z.ZodOptional<z.ZodString>;
    }, z.core.$strip>>;
    idempotencyKey: z.ZodOptional<z.ZodString>;
    origin: z.ZodDefault<z.ZodEnum<{
        desktop: "desktop";
        "browser-extension": "browser-extension";
        clipboard: "clipboard";
        "drag-drop": "drag-drop";
        scheduler: "scheduler";
    }>>;
}, z.core.$strip>;
export type EnqueueDownloadRequest = z.infer<typeof EnqueueDownloadRequestSchema>;
export declare const EnqueueBatchRequestSchema: z.ZodObject<{
    items: z.ZodArray<z.ZodObject<{
        url: z.ZodString;
        title: z.ZodOptional<z.ZodString>;
        filename: z.ZodOptional<z.ZodString>;
        saveDir: z.ZodOptional<z.ZodString>;
        category: z.ZodOptional<z.ZodEnum<{
            videos: "videos";
            audio: "audio";
            documents: "documents";
            images: "images";
            archives: "archives";
            applications: "applications";
            torrents: "torrents";
            other: "other";
        }>>;
        engine: z.ZodDefault<z.ZodEnum<{
            auto: "auto";
            aria2: "aria2";
            "yt-dlp": "yt-dlp";
        }>>;
        connections: z.ZodOptional<z.ZodNumber>;
        priority: z.ZodDefault<z.ZodNumber>;
        speedLimitBps: z.ZodOptional<z.ZodNumber>;
        startImmediately: z.ZodDefault<z.ZodBoolean>;
        formatId: z.ZodOptional<z.ZodString>;
        audioFormatId: z.ZodOptional<z.ZodString>;
        audioOnly: z.ZodOptional<z.ZodBoolean>;
        subtitleLanguages: z.ZodOptional<z.ZodArray<z.ZodString>>;
        conversion: z.ZodOptional<z.ZodObject<{
            mode: z.ZodDefault<z.ZodEnum<{
                original: "original";
                smart: "smart";
                custom: "custom";
            }>>;
            presetId: z.ZodOptional<z.ZodString>;
            outputFormat: z.ZodDefault<z.ZodEnum<{
                mp4: "mp4";
                mkv: "mkv";
                mov: "mov";
                webm: "webm";
                avi: "avi";
                m4v: "m4v";
                mxf: "mxf";
                ts: "ts";
                mp3: "mp3";
                wav: "wav";
                aac: "aac";
                m4a: "m4a";
                flac: "flac";
                ogg: "ogg";
                opus: "opus";
                aiff: "aiff";
            }>>;
            audioOnly: z.ZodOptional<z.ZodBoolean>;
            videoCodec: z.ZodOptional<z.ZodEnum<{
                copy: "copy";
                h264: "h264";
                hevc: "hevc";
                av1: "av1";
                vp8: "vp8";
                vp9: "vp9";
                mpeg2: "mpeg2";
                prores: "prores";
                dnxhd: "dnxhd";
                dnxhr: "dnxhr";
            }>>;
            audioCodec: z.ZodOptional<z.ZodEnum<{
                mp3: "mp3";
                aac: "aac";
                flac: "flac";
                opus: "opus";
                copy: "copy";
                vorbis: "vorbis";
                pcm_s16le: "pcm_s16le";
                pcm_s24le: "pcm_s24le";
                pcm_s24be: "pcm_s24be";
            }>>;
            resolution: z.ZodOptional<z.ZodString>;
            aspectRatio: z.ZodOptional<z.ZodString>;
            fps: z.ZodOptional<z.ZodUnion<readonly [z.ZodNumber, z.ZodLiteral<"original">]>>;
            constantFrameRate: z.ZodOptional<z.ZodBoolean>;
            videoBitrateKbps: z.ZodOptional<z.ZodNumber>;
            crf: z.ZodOptional<z.ZodNumber>;
            audioBitrateKbps: z.ZodOptional<z.ZodNumber>;
            sampleRate: z.ZodOptional<z.ZodNumber>;
            channels: z.ZodOptional<z.ZodNumber>;
            bitDepth: z.ZodOptional<z.ZodUnion<readonly [z.ZodLiteral<16>, z.ZodLiteral<24>]>>;
            encoderPreset: z.ZodOptional<z.ZodString>;
            proresProfile: z.ZodOptional<z.ZodEnum<{
                proxy: "proxy";
                lt: "lt";
                standard: "standard";
                hq: "hq";
            }>>;
            dnxhdProfile: z.ZodOptional<z.ZodString>;
            mxfBroadcastProfile: z.ZodOptional<z.ZodEnum<{
                xdcamhd422: "xdcamhd422";
                dnxhd_1080p25: "dnxhd_1080p25";
                dnxhd_1080p2997: "dnxhd_1080p2997";
            }>>;
            fastStart: z.ZodOptional<z.ZodBoolean>;
            hardwareAccel: z.ZodDefault<z.ZodEnum<{
                auto: "auto";
                hardware: "hardware";
                software: "software";
            }>>;
            allowCpuFallback: z.ZodDefault<z.ZodBoolean>;
            audioLanguage: z.ZodOptional<z.ZodString>;
            subtitleMode: z.ZodOptional<z.ZodEnum<{
                none: "none";
                embed: "embed";
                sidecar: "sidecar";
            }>>;
            subtitleLanguage: z.ZodOptional<z.ZodString>;
            keepOriginal: z.ZodDefault<z.ZodBoolean>;
            outputDir: z.ZodOptional<z.ZodString>;
            outputFilename: z.ZodOptional<z.ZodString>;
        }, z.core.$strip>>;
        expectedHash: z.ZodOptional<z.ZodObject<{
            algorithm: z.ZodEnum<{
                sha256: "sha256";
                md5: "md5";
                sha1: "sha1";
            }>;
            value: z.ZodString;
        }, z.core.$strip>>;
        headers: z.ZodOptional<z.ZodObject<{
            referer: z.ZodOptional<z.ZodString>;
            userAgent: z.ZodOptional<z.ZodString>;
        }, z.core.$strip>>;
        idempotencyKey: z.ZodOptional<z.ZodString>;
        origin: z.ZodDefault<z.ZodEnum<{
            desktop: "desktop";
            "browser-extension": "browser-extension";
            clipboard: "clipboard";
            "drag-drop": "drag-drop";
            scheduler: "scheduler";
        }>>;
    }, z.core.$strip>>;
}, z.core.$strip>;
export declare const StandaloneConversionRequestSchema: z.ZodObject<{
    inputPath: z.ZodString;
    outputDir: z.ZodString;
    outputFilename: z.ZodOptional<z.ZodString>;
    options: z.ZodObject<{
        mode: z.ZodDefault<z.ZodEnum<{
            original: "original";
            smart: "smart";
            custom: "custom";
        }>>;
        presetId: z.ZodOptional<z.ZodString>;
        outputFormat: z.ZodDefault<z.ZodEnum<{
            mp4: "mp4";
            mkv: "mkv";
            mov: "mov";
            webm: "webm";
            avi: "avi";
            m4v: "m4v";
            mxf: "mxf";
            ts: "ts";
            mp3: "mp3";
            wav: "wav";
            aac: "aac";
            m4a: "m4a";
            flac: "flac";
            ogg: "ogg";
            opus: "opus";
            aiff: "aiff";
        }>>;
        audioOnly: z.ZodOptional<z.ZodBoolean>;
        videoCodec: z.ZodOptional<z.ZodEnum<{
            copy: "copy";
            h264: "h264";
            hevc: "hevc";
            av1: "av1";
            vp8: "vp8";
            vp9: "vp9";
            mpeg2: "mpeg2";
            prores: "prores";
            dnxhd: "dnxhd";
            dnxhr: "dnxhr";
        }>>;
        audioCodec: z.ZodOptional<z.ZodEnum<{
            mp3: "mp3";
            aac: "aac";
            flac: "flac";
            opus: "opus";
            copy: "copy";
            vorbis: "vorbis";
            pcm_s16le: "pcm_s16le";
            pcm_s24le: "pcm_s24le";
            pcm_s24be: "pcm_s24be";
        }>>;
        resolution: z.ZodOptional<z.ZodString>;
        aspectRatio: z.ZodOptional<z.ZodString>;
        fps: z.ZodOptional<z.ZodUnion<readonly [z.ZodNumber, z.ZodLiteral<"original">]>>;
        constantFrameRate: z.ZodOptional<z.ZodBoolean>;
        videoBitrateKbps: z.ZodOptional<z.ZodNumber>;
        crf: z.ZodOptional<z.ZodNumber>;
        audioBitrateKbps: z.ZodOptional<z.ZodNumber>;
        sampleRate: z.ZodOptional<z.ZodNumber>;
        channels: z.ZodOptional<z.ZodNumber>;
        bitDepth: z.ZodOptional<z.ZodUnion<readonly [z.ZodLiteral<16>, z.ZodLiteral<24>]>>;
        encoderPreset: z.ZodOptional<z.ZodString>;
        proresProfile: z.ZodOptional<z.ZodEnum<{
            proxy: "proxy";
            lt: "lt";
            standard: "standard";
            hq: "hq";
        }>>;
        dnxhdProfile: z.ZodOptional<z.ZodString>;
        mxfBroadcastProfile: z.ZodOptional<z.ZodEnum<{
            xdcamhd422: "xdcamhd422";
            dnxhd_1080p25: "dnxhd_1080p25";
            dnxhd_1080p2997: "dnxhd_1080p2997";
        }>>;
        fastStart: z.ZodOptional<z.ZodBoolean>;
        hardwareAccel: z.ZodDefault<z.ZodEnum<{
            auto: "auto";
            hardware: "hardware";
            software: "software";
        }>>;
        allowCpuFallback: z.ZodDefault<z.ZodBoolean>;
        audioLanguage: z.ZodOptional<z.ZodString>;
        subtitleMode: z.ZodOptional<z.ZodEnum<{
            none: "none";
            embed: "embed";
            sidecar: "sidecar";
        }>>;
        subtitleLanguage: z.ZodOptional<z.ZodString>;
        keepOriginal: z.ZodDefault<z.ZodBoolean>;
        outputDir: z.ZodOptional<z.ZodString>;
        outputFilename: z.ZodOptional<z.ZodString>;
    }, z.core.$strip>;
}, z.core.$strip>;
export type StandaloneConversionRequest = z.infer<typeof StandaloneConversionRequestSchema>;
export declare const AppSettingsSchema: z.ZodObject<{
    general: z.ZodObject<{
        defaultDownloadDir: z.ZodString;
        language: z.ZodDefault<z.ZodString>;
        theme: z.ZodDefault<z.ZodEnum<{
            system: "system";
            light: "light";
            dark: "dark";
        }>>;
        launchAtStartup: z.ZodDefault<z.ZodBoolean>;
        minimizeToTray: z.ZodDefault<z.ZodBoolean>;
        closeToTray: z.ZodDefault<z.ZodBoolean>;
        notificationsEnabled: z.ZodDefault<z.ZodBoolean>;
        completionSoundEnabled: z.ZodDefault<z.ZodBoolean>;
        rememberLastDialogOptions: z.ZodDefault<z.ZodBoolean>;
    }, z.core.$strip>;
    downloads: z.ZodObject<{
        maxConcurrentDownloads: z.ZodDefault<z.ZodNumber>;
        defaultConnections: z.ZodDefault<z.ZodUnion<readonly [z.ZodLiteral<1>, z.ZodLiteral<4>, z.ZodLiteral<8>, z.ZodLiteral<16>, z.ZodLiteral<32>]>>;
        maxRetries: z.ZodDefault<z.ZodNumber>;
        retryBaseDelayMs: z.ZodDefault<z.ZodNumber>;
        globalSpeedLimitBps: z.ZodDefault<z.ZodNumber>;
        perDownloadSpeedLimitBps: z.ZodDefault<z.ZodNumber>;
        autoResumeOnStartup: z.ZodDefault<z.ZodBoolean>;
        categorizeByFolder: z.ZodDefault<z.ZodBoolean>;
        duplicatePolicy: z.ZodDefault<z.ZodEnum<{
            rename: "rename";
            ask: "ask";
            skip: "skip";
        }>>;
        filenameTemplate: z.ZodDefault<z.ZodString>;
        stagingStrategy: z.ZodDefault<z.ZodEnum<{
            custom: "custom";
            "same-volume": "same-volume";
        }>>;
        customStagingDir: z.ZodDefault<z.ZodString>;
        torrentSeedRatioLimit: z.ZodDefault<z.ZodNumber>;
        torrentSeedTimeMinutes: z.ZodDefault<z.ZodNumber>;
        torrentEnableDht: z.ZodDefault<z.ZodBoolean>;
        proxyMode: z.ZodDefault<z.ZodEnum<{
            none: "none";
            system: "system";
            manual: "manual";
        }>>;
        proxyUrl: z.ZodDefault<z.ZodString>;
    }, z.core.$strip>;
    media: z.ZodObject<{
        defaultSourceQuality: z.ZodDefault<z.ZodEnum<{
            best: "best";
            "2160p": "2160p";
            "1440p": "1440p";
            "1080p": "1080p";
            "720p": "720p";
            "480p": "480p";
            "audio-only": "audio-only";
        }>>;
        defaultVideoFormat: z.ZodDefault<z.ZodEnum<{
            mp4: "mp4";
            mkv: "mkv";
            mov: "mov";
            webm: "webm";
            avi: "avi";
            m4v: "m4v";
            mxf: "mxf";
            ts: "ts";
        }>>;
        defaultAudioFormat: z.ZodDefault<z.ZodEnum<{
            mp3: "mp3";
            wav: "wav";
            aac: "aac";
            m4a: "m4a";
            flac: "flac";
            ogg: "ogg";
            opus: "opus";
            aiff: "aiff";
        }>>;
        defaultPresetId: z.ZodDefault<z.ZodString>;
        hardwareAccel: z.ZodDefault<z.ZodEnum<{
            auto: "auto";
            hardware: "hardware";
            software: "software";
        }>>;
        allowCpuFallback: z.ZodDefault<z.ZodBoolean>;
        keepOriginalMedia: z.ZodDefault<z.ZodBoolean>;
        maxConcurrentConversions: z.ZodDefault<z.ZodNumber>;
        embedThumbnails: z.ZodDefault<z.ZodBoolean>;
        preserveChapters: z.ZodDefault<z.ZodBoolean>;
    }, z.core.$strip>;
    browser: z.ZodObject<{
        mediaDetectionEnabled: z.ZodDefault<z.ZodBoolean>;
        floatingButtonEnabled: z.ZodDefault<z.ZodBoolean>;
        downloadInterceptionEnabled: z.ZodDefault<z.ZodBoolean>;
        interceptionMinSizeBytes: z.ZodDefault<z.ZodNumber>;
        excludedSites: z.ZodDefault<z.ZodArray<z.ZodString>>;
    }, z.core.$strip>;
    privacy: z.ZodObject<{
        clipboardMonitoringEnabled: z.ZodDefault<z.ZodBoolean>;
        historyRetentionDays: z.ZodDefault<z.ZodNumber>;
        redactLogsOnExport: z.ZodDefault<z.ZodBoolean>;
        warnBeforeOpeningExecutables: z.ZodDefault<z.ZodBoolean>;
    }, z.core.$strip>;
    advanced: z.ZodObject<{
        aria2RpcPort: z.ZodDefault<z.ZodNumber>;
        logLevel: z.ZodDefault<z.ZodEnum<{
            error: "error";
            warn: "warn";
            info: "info";
            debug: "debug";
        }>>;
        retainPreviousEngineVersion: z.ZodDefault<z.ZodBoolean>;
    }, z.core.$strip>;
}, z.core.$strip>;
export type AppSettings = z.infer<typeof AppSettingsSchema>;
export declare const ScheduledJobSchema: z.ZodObject<{
    id: z.ZodString;
    name: z.ZodString;
    enabled: z.ZodBoolean;
    action: z.ZodEnum<{
        start_queue: "start_queue";
        pause_all: "pause_all";
        enqueue_url: "enqueue_url";
    }>;
    cronOrTime: z.ZodString;
    daysOfWeek: z.ZodDefault<z.ZodArray<z.ZodNumber>>;
    targetUrl: z.ZodOptional<z.ZodString>;
    lastRunAt: z.ZodOptional<z.ZodNullable<z.ZodString>>;
    nextRunAt: z.ZodOptional<z.ZodNullable<z.ZodString>>;
}, z.core.$strip>;
export type ScheduledJob = z.infer<typeof ScheduledJobSchema>;
export declare const NativeMessageCommandSchema: z.ZodEnum<{
    ping: "ping";
    get_status: "get_status";
    analyze_url: "analyze_url";
    enqueue_download: "enqueue_download";
    enqueue_batch: "enqueue_batch";
    get_job_status: "get_job_status";
    open_app: "open_app";
    get_capabilities: "get_capabilities";
}>;
export declare const NativeMessageRequestSchema: z.ZodObject<{
    protocolVersion: z.ZodLiteral<1>;
    requestId: z.ZodString;
    idempotencyKey: z.ZodOptional<z.ZodString>;
    command: z.ZodEnum<{
        ping: "ping";
        get_status: "get_status";
        analyze_url: "analyze_url";
        enqueue_download: "enqueue_download";
        enqueue_batch: "enqueue_batch";
        get_job_status: "get_job_status";
        open_app: "open_app";
        get_capabilities: "get_capabilities";
    }>;
    originExtensionId: z.ZodOptional<z.ZodString>;
    payload: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodUnknown>>;
}, z.core.$strip>;
export type NativeMessageRequest = z.infer<typeof NativeMessageRequestSchema>;
export declare const NativeMessageResponseSchema: z.ZodObject<{
    protocolVersion: z.ZodLiteral<1>;
    requestId: z.ZodString;
    ok: z.ZodBoolean;
    data: z.ZodOptional<z.ZodUnknown>;
    error: z.ZodOptional<z.ZodObject<{
        code: z.ZodString;
        message: z.ZodString;
    }, z.core.$strip>>;
}, z.core.$strip>;
export type NativeMessageResponse = z.infer<typeof NativeMessageResponseSchema>;
export interface DownloadJobRecord {
    id: string;
    idempotencyKey: string | null;
    url: string;
    normalizedUrl: string;
    site: string;
    sourceKind: string;
    engine: 'aria2' | 'yt-dlp';
    engineGid: string | null;
    title: string;
    filename: string;
    saveDir: string;
    finalPath: string | null;
    tempDir: string | null;
    category: string;
    mimeType: string | null;
    state: z.infer<typeof DownloadStateSchema>;
    progress: number;
    downloadedBytes: number;
    totalBytes: number | null;
    speedBps: number;
    etaSec: number | null;
    connections: number;
    priority: number;
    speedLimitBps: number;
    supportsResume: boolean;
    etag: string | null;
    lastModified: string | null;
    retryCount: number;
    maxRetries: number;
    errorCode: string | null;
    errorMessage: string | null;
    thumbnail: string | null;
    formatId: string | null;
    audioFormatId: string | null;
    conversionJson: string | null;
    headersJson: string | null;
    expectedHashJson: string | null;
    metadataJson: string | null;
    origin: string;
    createdAt: string;
    updatedAt: string;
    completedAt: string | null;
}
export interface ConversionJobRecord {
    id: string;
    downloadJobId: string | null;
    inputPath: string;
    outputDir: string;
    outputPath: string | null;
    presetId: string | null;
    optionsJson: string;
    state: z.infer<typeof ConversionStateSchema>;
    progress: number;
    fps: number;
    speedRatio: number;
    etaSec: number | null;
    encoderUsed: string | null;
    hardwareAccelerated: boolean;
    fallbackReason: string | null;
    errorMessage: string | null;
    createdAt: string;
    updatedAt: string;
    completedAt: string | null;
}
export interface SpeedSample {
    timestamp: number;
    speedBps: number;
}
export interface EngineHealthItem {
    name: 'aria2' | 'yt-dlp' | 'deno' | 'ffmpeg' | 'ffprobe' | 'native-host';
    installed: boolean;
    version: string | null;
    path: string | null;
    sha256: string | null;
    healthy: boolean;
    capabilities: string[];
    lastVerifiedAt: string | null;
    error: string | null;
}
//# sourceMappingURL=schemas.d.ts.map