/**
 * Spicy Lyrics Provider Addon
 * Spicy Lyrics API를 통해 가사(노래방, 싱크, 일반)를 제공합니다.
 *
 * @addon-type lyrics
 * @id spicy
 * @name Spicy Lyrics
 * @version 1.0.0
 * @author ivLis STUDIO / Spikerko
 * @supports karaoke: true
 * @supports synced: true
 * @supports unsynced: true
 */

(() => {
    'use strict';

    // ============================================
    // Addon Metadata
    // ============================================

    const ADDON_INFO = {
        id: 'spicy',
        name: 'Spicy Lyrics',
        author: 'ivLis STUDIO / Spikerko',
        version: '1.0.0',
        description: {
            en: 'Get rich Karaoke (syllable-level), Synced (line-level), and Plain lyrics from Spicy Lyrics API',
            ko: 'Spicy Lyrics API에서 단어별 노래방 가사, 싱크 가사, 일반 가사를 가져옵니다',
            ja: 'Spicy Lyrics APIからカラ오케、同期、および通常の歌詞を取得します',
            de: 'Karaoke, synchronisierte und un-synchronisierte Songtexte von Spicy Lyrics abrufen'
        },
        // 지원하는 가사 유형
        supports: {
            karaoke: true,   // 노래방 가사 지원 (단어별 타이밍)
            synced: true,     // 싱크 가사 지원 (줄별 타이밍)
            unsynced: true    // 일반 가사 지원 (타이밍 없음)
        },
        // ivLyrics Sync 데이터 자동 적용 여부
        useIvLyricsSync: true,
        // 아이콘 (SVG path) - Microphone Icon
        icon: 'M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3zm5 10a5 5 0 0 1-10 0V11H5v1a7 7 0 0 0 6 6.92V21h-3v1h8v-1h-3v-2.08A7 7 0 0 0 19 12v-1h-2v1z'
    };

    // ============================================
    // API Helper Functions
    // ============================================

    /**
     * Spotify Active Access Token을 가져옵니다.
     * @returns {Promise<string|null>}
     */
    async function getSpotifyAccessToken() {
        const Spotify = window.Spicetify;
        if (!Spotify) {
            console.warn('[Spicy Lyrics Addon] Spicetify not defined.');
            return null;
        }

        // 1. 신규 버전 Spotify에서 Session 사용 (가장 안정적이고 빠름)
        if (Spotify.Platform?.Session?.accessToken) {
            return Spotify.Platform.Session.accessToken;
        }

        // 2. CosmosAsync를 통해 토큰 획득 시도
        try {
            const result = await Spotify.CosmosAsync.get('sp://oauth/v2/token');
            if (result && result.accessToken) {
                return result.accessToken;
            }
        } catch (error) {
            console.warn(`[Spicy Lyrics Addon] Cosmos token fetch failed: ${error.message}`);
        }

        return null;
    }

    // ============================================
    // Addon Implementation
    // ============================================

    /**
     * Checks if two lyric lines have a genuine simultaneous/vocal-overlap relationship
     * rather than a simple sequential transition overlap.
     */
    function isGenuineOverlap(lineA, lineB) {
        const startA = lineA.startTime;
        const endA = lineA.endTime;
        const startB = lineB.startTime;
        const endB = lineB.endTime;

        const durA = endA - startA;
        const durB = endB - startB;

        const overlap = Math.max(0, Math.min(endA, endB) - Math.max(startA, startB));
        if (overlap <= 0) return false;

        const minDur = Math.min(durA, durB);
        if (minDur <= 0) return false;

        // Genuine overlap if overlapping by >= 1200ms OR >= 30% of the shorter line's duration
        return overlap >= 1200 || (overlap / minDur) >= 0.30;
    }

    const SpicyLyricsAddon = {
        ...ADDON_INFO,

        /**
         * 초기화
         */
        async init() {
            console.log(`[Spicy Lyrics Addon] Initialized (v${ADDON_INFO.version})`);
        },

        /**
         * 설정 UI
         */
        getSettingsUI() {
            const React = Spicetify.React;

            return function SpicyLyricsSettings() {
                return React.createElement('div', { className: 'ai-addon-settings spicy-settings' },
                    React.createElement('div', { className: 'ai-addon-setting', style: { marginTop: '20px' } },
                        React.createElement('div', { className: 'ai-addon-info-box' },
                            React.createElement('p', { style: { fontWeight: 'bold', marginBottom: '8px' } }, 'Spicy Lyrics Features'),
                            React.createElement('p', null, 'This addon retrieves high-quality lyrics from api.spicylyrics.org.'),
                            React.createElement('ul', { style: { paddingLeft: '20px', marginTop: '8px', opacity: 0.8 } },
                                React.createElement('li', null, 'Word-by-word Karaoke highlighting (Syllable-level synced)'),
                                React.createElement('li', null, 'High-quality line-level synced and static plain lyrics'),
                                React.createElement('li', null, 'Automatic fallback when Karaoke lyrics are not available')
                            )
                        )
                    )
                );
            };
        },

        /**
         * 가사 가져오기
         * @param {Object} info - 트랙 정보 { uri, title, artist, album, duration }
         * @returns {Promise<LyricsResult>}
         */
        async getLyrics(info) {
            console.log('[Spicy Lyrics Addon] getLyrics called for:', info.title, '-', info.artist, `(URI: ${info.uri})`);

            const result = {
                uri: info.uri,
                provider: 'spicy',
                karaoke: null,
                synced: null,
                unsynced: null,
                copyright: null,
                error: null
            };

            const trackId = window.LyricsService?.extractTrackId?.(info.uri)
                || window.ivLyricsTrackIdentity?.extractTrackId?.(info.uri)
                || (info.uri ? info.uri.split(':')[2] : '');

            if (!trackId) {
                result.error = 'Missing Spotify track ID';
                console.error('[Spicy Lyrics Addon] Missing Spotify track ID for URI:', info.uri);
                return result;
            }

            const token = await getSpotifyAccessToken();
            if (!token) {
                result.error = 'Failed to retrieve Spotify access token';
                console.error('[Spicy Lyrics Addon] Failed to retrieve Spotify access token.');
                return result;
            }

            try {
                const requestBody = {
                    queries: [
                        {
                            operation: 'lyrics',
                            variables: {
                                id: trackId,
                                auth: 'SpicyLyrics-WebAuth'
                            }
                        }
                    ],
                    client: {
                        version: '5.22.3'
                    }
                };

                console.log('[Spicy Lyrics Addon] Querying Spicy Lyrics API...', requestBody);

                // Spicy Lyrics API POST Query 호출
                const response = await fetch('https://api.spicylyrics.org/query', {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'SpicyLyrics-Version': '5.22.3',
                        'SpicyLyrics-WebAuth': `Bearer ${token}`
                    },
                    body: JSON.stringify(requestBody)
                });

                console.log('[Spicy Lyrics Addon] Received response status:', response.status);

                if (!response.ok) {
                    result.error = `HTTP error ${response.status}`;
                    console.error('[Spicy Lyrics Addon] HTTP request failed with status:', response.status);
                    return result;
                }

                const data = await response.json();
                console.log('[Spicy Lyrics Addon] Parse response JSON:', data);

                // API returns a notice object at index 0, so search robustly for the query object containing the result
                const lyricsQuery = data?.queries?.find(q => q.operation === 'lyrics' || q.result !== undefined);
                const lyricsQueryData = lyricsQuery?.result?.data;
                const httpStatus = lyricsQuery?.result?.httpStatus;

                if (httpStatus !== 200 || !lyricsQueryData) {
                    result.error = `API error ${httpStatus || 'unknown'}`;
                    console.warn(`[Spicy Lyrics Addon] API returned non-200 status (${httpStatus}) or missing data.`);
                    return result;
                }

                const lyrics = lyricsQueryData;
                console.log('[Spicy Lyrics Addon] Successfully fetched lyrics data. Type:', lyrics.Type);

                // Song Writers mapping to copyright
                if (lyrics.SongWriters && Array.isArray(lyrics.SongWriters)) {
                    result.copyright = `Written by: ${lyrics.SongWriters.join(', ')}`;
                }

                // ============================================
                // Type 1: Syllable (Karaoke) Lyrics
                // ============================================
                if (lyrics.Type === 'Syllable' && Array.isArray(lyrics.Content)) {

                    /**
                     * Build a syllable array from a vocal part (Lead or Background item).
                     * Returns { text, syllables, startTime, endTime }.
                     */
                    const buildVocalPart = (part) => {
                        if (!part || !Array.isArray(part.Syllables) || part.Syllables.length === 0) {
                            return null;
                        }
                        let partText = '';
                        const syllables = part.Syllables.map((syl, sylIdx) => {
                            const sylText = syl.Text || '';
                            const nextSyl = part.Syllables[sylIdx + 1];
                            const prevSyl = part.Syllables[sylIdx - 1];
                            const appendSpace = !syl.IsPartOfWord && nextSyl;
                            partText += (sylIdx > 0 && prevSyl && !prevSyl.IsPartOfWord ? ' ' : '') + sylText;
                            return {
                                text: sylText + (appendSpace ? ' ' : ''),
                                startTime: Math.round(syl.StartTime * 1000),
                                endTime: Math.round(syl.EndTime * 1000)
                            };
                        }).filter(Boolean);

                        if (!syllables.length) return null;
                        return {
                            text: partText.trim(),
                            syllables,
                            startTime: Math.round(part.StartTime * 1000),
                            endTime: Math.round(part.EndTime * 1000)
                        };
                    };

                    const parsedKaraoke = lyrics.Content.map(line => {
                        if (!line.Lead || !Array.isArray(line.Lead.Syllables)) {
                            return null;
                        }

                        // Determine speaker from OppositeAligned flag
                        // OppositeAligned = true → second voice (speaker b), false/undefined → first voice (speaker a)
                        const speaker = line.OppositeAligned ? 'b' : 'a';

                        const leadPart = buildVocalPart(line.Lead);
                        if (!leadPart) return null;

                        // Build background vocal parts (duet partner, harmony, etc.)
                        const backgroundParts = Array.isArray(line.Background)
                            ? line.Background.map((bg, bgIdx) => {
                                const bgPart = buildVocalPart(bg);
                                if (!bgPart) return null;
                                return {
                                    id: `bg-${bgIdx}`,
                                    role: 'background',
                                    speaker: speaker === 'a' ? 'b' : 'a',
                                    kind: 'vocal',
                                    text: bgPart.text,
                                    syllables: bgPart.syllables,
                                    startTime: bgPart.startTime,
                                    endTime: bgPart.endTime
                                };
                            }).filter(Boolean)
                            : [];

                        // Compute overall line time range (covering both lead and background)
                        const allTimes = [
                            leadPart.startTime, leadPart.endTime,
                            ...backgroundParts.flatMap(p => [p.startTime, p.endTime])
                        ].filter(Number.isFinite);
                        const lineStartTime = allTimes.length ? Math.min(...allTimes) : leadPart.startTime;
                        const lineEndTime   = allTimes.length ? Math.max(...allTimes) : leadPart.endTime;

                        return {
                            startTime: lineStartTime,
                            endTime:   lineEndTime,
                            text:      leadPart.text,
                            speaker,
                            kind:      'vocal',
                            vocals: {
                                lead: {
                                    id:        'lead',
                                    role:      'lead',
                                    speaker,
                                    kind:      'vocal',
                                    text:      leadPart.text,
                                    syllables: leadPart.syllables,
                                    startTime: leadPart.startTime,
                                    endTime:   leadPart.endTime
                                },
                                background: backgroundParts
                            }
                        };
                    }).filter(Boolean);

                    // Sort by startTime
                    parsedKaraoke.sort((a, b) => a.startTime - b.startTime);

                    // Post-process to merge overlapping/simultaneous karaoke lines
                    const mergedKaraoke = [];
                    parsedKaraoke.forEach(line => {
                        if (mergedKaraoke.length === 0) {
                            mergedKaraoke.push(line);
                            return;
                        }
                        const last = mergedKaraoke[mergedKaraoke.length - 1];
                        // Use smart overlap check to merge only genuine simultaneous/duet lines
                        if (isGenuineOverlap(last, line)) {
                            last.endTime = Math.max(last.endTime, line.endTime);
                            last.text += ' / ' + line.text;
                            
                            // Convert the overlapping line's lead to a background part
                            // Generate a completely unique ID to prevent React duplicate key warnings
                            const mergedBg = {
                                id: `bg-merged-${line.vocals.lead.id || 'lead'}-${line.startTime}`,
                                role: 'background',
                                speaker: line.vocals.lead.speaker,
                                kind: line.vocals.lead.kind || 'vocal',
                                text: line.vocals.lead.text,
                                syllables: line.vocals.lead.syllables,
                                startTime: line.vocals.lead.startTime,
                                endTime: line.vocals.lead.endTime
                            };
                            last.vocals.background = last.vocals.background || [];
                            last.vocals.background.push(mergedBg);
                            
                            // Add any background parts of the overlapping line too
                            if (Array.isArray(line.vocals.background)) {
                                line.vocals.background.forEach((bg, bgIdx) => {
                                    last.vocals.background.push({
                                        ...bg,
                                        id: `bg-merged-${bg.id || bgIdx}-${line.startTime}`
                                    });
                                });
                            }
                        } else {
                            mergedKaraoke.push(line);
                        }
                    });

                    result.karaoke = mergedKaraoke;

                    // Synced fallback – preserve speaker so the renderer keeps voice colours
                    result.synced = result.karaoke.map(line => ({
                        startTime: line.startTime,
                        endTime:   line.endTime,
                        text:      line.text,
                        speaker:   line.speaker,
                        kind:      line.kind
                    }));
                    result.unsynced = result.karaoke.map(line => ({
                        text: line.text
                    }));

                    console.log(`[Spicy Lyrics Addon] Parsed ${result.karaoke.length} syllable/karaoke lines (with overlapping/multi-voice merge).`);

                // ============================================
                // Type 2: Line (Synced) Lyrics
                // ============================================
                } else if (lyrics.Type === 'Line' && Array.isArray(lyrics.Content)) {
                    const parsedSynced = lyrics.Content.map(line => ({
                        startTime: Math.round(line.StartTime * 1000),
                        endTime:   line.EndTime != null ? Math.round(line.EndTime * 1000) : (Math.round(line.StartTime * 1000) + 4000),
                        text:      line.Text || '',
                        speaker:   line.OppositeAligned ? 'b' : 'a',
                        kind:      'vocal'
                    })).filter(Boolean);

                    // Sort by startTime
                    parsedSynced.sort((a, b) => a.startTime - b.startTime);

                    // Merge overlapping line-synced lines
                    const mergedSynced = [];
                    parsedSynced.forEach(line => {
                        if (mergedSynced.length === 0) {
                            mergedSynced.push(line);
                            return;
                        }
                        const last = mergedSynced[mergedSynced.length - 1];
                        if (isGenuineOverlap(last, line)) {
                            last.endTime = Math.max(last.endTime, line.endTime);
                            last.text += ' / ' + line.text;
                        } else {
                            mergedSynced.push(line);
                        }
                    });

                    result.synced = mergedSynced;
                    result.unsynced = mergedSynced.map(line => ({
                        text: line.text
                    }));
                    result.karaoke = null;

                    console.log(`[Spicy Lyrics Addon] Parsed ${result.synced.length} line-synced lines (with overlapping merge).`);

                // ============================================
                // Type 3: Static (Plain) Lyrics
                // ============================================
                } else if (lyrics.Type === 'Static' && Array.isArray(lyrics.Lines)) {
                    result.unsynced = lyrics.Lines.map(line => ({
                        text: line.Text || ''
                    }));
                    result.synced = null;
                    result.karaoke = null;

                    console.log(`[Spicy Lyrics Addon] Parsed ${result.unsynced.length} static plain lines.`);

                } else {
                    result.error = `Unsupported lyrics type: ${lyrics.Type}`;
                    console.error(`[Spicy Lyrics Addon] Unsupported lyrics type: ${lyrics.Type}`);
                }

                return result;

            } catch (err) {
                result.error = err.message || 'Request failed';
                console.error('[Spicy Lyrics Addon] Fetch failed with error:', err);
                return result;
            }
        }
    };

    // ============================================
    // Registration
    // ============================================

    const registerAddon = () => {
        if (window.LyricsAddonManager) {
            window.LyricsAddonManager.register(SpicyLyricsAddon);
        } else {
            setTimeout(registerAddon, 100);
        }
    };

    registerAddon();

    window.__ivLyricsDebugLog?.('[Spicy Lyrics Addon] Module loaded');
})();
