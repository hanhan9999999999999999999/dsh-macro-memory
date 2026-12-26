# SKELETON · 项目骨架索引

> 本文件由 `node tools/skeleton.mjs` 从源码扫描生成，**不要手改**。
> 校验：`node tools/skeleton.mjs --check`（代码与文档不同步时 exit 1）。

- 包名 / 版本：`dsh-macro-memory` @ `0.81.2`
- 入口：`lib/index.js`
- 规模：lib 96 个 JS 文件 · vendor 54 个 · docs 25 份 · 探针 236 支

## 1. 发布面

| 键 | 值 |
| --- | --- |
| exports | `.` `./core` `./mcp` `./cli` `./ui` `./client` `./dsh` `./cordis.patch.yml` `./package.json` |
| bin | `macro-memory` → `./bin/macro-memory.mjs` `dsh-macro-memory` → `./bin/macro-memory.mjs` |
| scripts | `build:client` `verify` `probe` `dual` `pack:dual` `probe:core` `mcp` `doctor` `sea` `pack:sea` `formula` `ci` |
| files | `bin` `lib` `vendor` `docs/images` `docs/MAC.md` `docs/CHANGELOG.md` `docs/EVAL-CLAIMS.md` `cordis.patch.yml` `README.md` `README.en.md` |

## 2. 目录分层

| 目录 | 文件数 | 体量 |
| --- | --- | --- |
| `lib` | 2 | 313.4 KB |
| `lib/core` | 18 | 212.8 KB |
| `lib/dense` | 1 | 5.6 KB |
| `lib/macro` | 67 | 1472.8 KB |
| `lib/mcp` | 2 | 13.7 KB |
| `lib/rerank` | 4 | 50.4 KB |
| `lib/ui` | 2 | 32.3 KB |
| `vendor/cosmokit` | 1 | 16.8 KB |
| `vendor/dsh-memory-nebula` | 48 | 1337.7 KB |
| `vendor/meow-memory` | 3 | 1266.1 KB |
| `vendor/schemastery` | 2 | 45.9 KB |

## 3. 模块清单（lib/**，导出名:行号）

| 文件 | KB | 导出 |
| --- | --- | --- |
| `lib/client.js` | 260.3 | — |
| `lib/core/agents-file.js` | 9.9 | `DEFAULT_TARGETS:16` `isProtectedTarget:24` `resolveTargets:143` `applyBlock:203` `removeBlock:227` `inspectBlock:243` |
| `lib/core/breadcrumb.js` | 6.6 | `BREADCRUMB_REL:26` `BREADCRUMB_CAP:27` `HEARTBEAT_MS:28` `breadcrumbFile:37` `makeBreadcrumbs:56` |
| `lib/core/client.js` | 27.0 | `SERVE_FILE:27` `PENDING_FILE:29` `DEDUP_WINDOW:35` `DEAD_FILE:39` `serveFilePath:46` `pendingFilePath:50` `readServeInfo:135` `writeServeInfo:148` `removeServeInfo:178` `makeRequestId:190` `request:245` `discover:279` `enqueuePending:314` `readPending:329` `rewritePending:338` `pendingCount:346` `deadLetterCount:354` `appendDeadLetter:370` `readOnlyOfflineText:383` `flushPending:401` `modeNote:496` `offlineText:501` `backlogText:535` `sharedCall:549` |
| `lib/core/config.js` | 10.1 | `CONFIG_VERSION:21` `defaultConfig:24` `loadConfig:92` `mergeConfig:114` `writeConfigFile:208` `saveConfig:218` |
| `lib/core/daemon.js` | 16.1 | `MAC_LABEL:20` `LINUX_SERVICE:21` `WIN_TASK_NAME:22` `WIN_LEGACY_TASK_NAME:24` `winTaskName:30` `daemonSpec:147` `installDaemon:262` `uninstallDaemon:321` `daemonStatus:400` |
| `lib/core/dbbroken.js` | 1.4 | `isDbBrokenError:11` `dbBrokenHelp:16` |
| `lib/core/engine.js` | 35.5 | `DEFAULT_TOOL_WAIT_MS:38` `CORE_NAME:41` `makeExec:50` `createMacroEngine:115` |
| `lib/core/fence.js` | 9.0 | `FENCE_BEGIN:14` `FENCE_END:15` `FENCE_VERSION:16` `detectEol:38` `renderBlock:47` `locateAll:66` `locate:105` `spliceBlock:114` `stripBlock:173` `looksEmpty:184` |
| `lib/core/foreign-private.js` | 6.0 | `foreignPrivateIds:96` `clearForeignPrivateCache:152` |
| `lib/core/index.js` | 2.6 | — |
| `lib/core/jsonl.js` | 2.0 | `appendLine:38` |
| `lib/core/migrate.js` | 4.5 | `SCHEMA_VERSION:18` `readSchemaVersion:28` `stampSchema:42` `checkSchema:55` `probeSchemaFile:64` `schemaRefusalText:78` |
| `lib/core/mini-host.js` | 10.3 | `createMiniHost:62` |
| `lib/core/owner.js` | 26.7 | `SCOPES:17` `DEFAULT_SCOPE_BY_LEVEL:20` `defaultScopeOf:67` `normalizeScope:72` `createOwnerStore:81` `tagOwners:489` `labelOf:531` `buildVisibility:552` |
| `lib/core/paths.js` | 5.0 | `APP_DIR_NAME:21` `defaultDataDir:33` `resolveDataDir:58` `dbDirOf:75` `detectHomeDir:96` `CONFIG_FILE:109` |
| `lib/core/serve.js` | 27.4 | `startServe:654` `serveStats:667` |
| `lib/core/trust.js` | 10.0 | `CREATION_IGNORE:35` `CREATION_PREFIX:52` `isCreationArtifact:55` `normalizeWorkspacePath:66` `markersDirOf:94` `markerPathOf:98` `readTrustMarker:104` `isTrusted:114` `trustWorkspace:120` `untrustWorkspace:142` `listTrusted:152` `ensureTrust:195` |
| `lib/dense/provision.js` | 5.6 | `DENSE_REPO:24` `DENSE_FILES:31` `denseModelReady:40` `pickDenseDir:58` `provisionDense:95` |
| `lib/index.js` | 53.1 | `name:47` `version:48` `inject:49` `parseCjkWeight:52` `MACRO_DEFAULTS:61` `isVolatileRef:317` `readConfigRoot:325` `Config:348` `resolveConfig:440` `surfaceConfig:467` `apply:484` |
| `lib/macro/ambient.js` | 26.8 | `AMBIENT_NAME:32` `AMBIENT_ORDER:34` `AMBIENT_MAX_CHARS:36` `AMBIENT_MAX_CHARS_HARD:43` `AMBIENT_TTL_MS:45` `AMBIENT_RULE_MAX:47` `AMBIENT_RULE_CHARS:49` `AMBIENT_PROJECT_MAX:51` `AMBIENT_TODO_MAX:53` `AMBIENT_TODO_CHARS:54` `AMBIENT_TODO_FRESH_DAYS:56` `AMBIENT_TAIL_MARK:58` `AMBIENT_WIDE_CHARS:66` `ambientAllowed:78` `ambientEnabledOf:119` `ambientCharsOf:124` `cutByCodePoint:143` `buildAmbient:225` `RESIDENT_VERSION:334` `buildResident:351` `createAmbient:469` |
| `lib/macro/anchors.js` | 6.6 | `QUOTE_MAX:33` `REF_MAX:35` `contentHashOf:37` `saveAnchor:68` `readAnchor:101` `anchorSavedNote:153` `anchorNote:162` |
| `lib/macro/argnotes.js` | 2.2 | `asOfNote:10` `privacyNote:21` `ownerNote:29` `argNotes:40` |
| `lib/macro/assurance.js` | 9.3 | `EVIDENCE_LEVELS:14` `EVIDENCE_REF_MAX:15` `normalizeEvidenceLevel:45` `seedEvidenceLevel:52` `evidenceLabel:56` `readEvidence:85` `saveEvidence:115` `evidenceSavedNote:177` `evidenceNote:189` |
| `lib/macro/brand.js` | 4.0 | `BRAND_MAP:13` `brandText:33` `nameHints:44` `ORIGINAL_MARK:50` `withNameHints:61` `brandDeep:73` |
| `lib/macro/bridge.js` | 7.1 | `DEFAULT_TOOL_WAIT_MS:28` `CONTENT_TOOLS:31` `createBridge:43` |
| `lib/macro/chain.js` | 14.5 | `SUPERSEDE_MARK:37` `shortId:65` `prefixState:73` `headMatch:93` `supersededBy:105` `successionOf:154` `successionNote:253` |
| `lib/macro/clip.js` | 2.0 | `ELLIPSIS:9` `cutHead:18` `cutTail:27` `clipText:36` `charCount:47` `clipCounted:52` |
| `lib/macro/contract.js` | 30.2 | `NODE_MISSING_MARK:66` `LINKED_MARK:69` `MISSING_PAIR_MARK:72` `SELF_PAIR_MARK:75` `NOT_READY_MARK:78` `PATH_MISSING_NODES_MARK:96` `PATH_NOT_IN_GRAPH_MARK:97` `PATH_UNRELATED_MARK:98` `PATH_ENGINE_STALE_MARK:99` `PATH_EMPTY_GRAPH_MARK:104` `pathAnswerKind:116` `RECALL_EMPTY_GRAPH_MARK:141` `RECALL_NO_MATCH_MARK:142` `recallAnswerKind:150` `HYGIENE_EMPTY_GRAPH_MARK:167` `hygieneAnswerKind:174` `STATS_EMPTY_GRAPH_MARK:191` `statsAnswerKind:198` `INSPECT_EMPTY_GRAPH_MARK:221` `INSPECT_NOT_FOUND_MARK:222` `inspectAnswerKind:225` `SOURCES_EMPTY_MARK:246` `sourcesAnswerKind:249` `BRIDGE_EMPTY_MARK:266` `BRIDGE_NOT_EMPTY_MEMORY_MARK:267` `bridgeAnswerKind:270` `SIMILAR_NOT_COMPUTED_MARK:292` `SIMILAR_NONE_MARK:293` `SIMILAR_AMBIGUOUS_MARK:295` `SIMILAR_NOT_FOUND_MARK:296` `similarAnswerKind:299` `PROJECT_NAME_NOT_FOUND_MARK:321` `PROJECT_OTHER_LAYERS_MARK:322` `PROJECT_TRULY_EMPTY_MARK:323` `projectAnswerKind:326` `DREAM_NOTHING_MARK:344` `DREAM_BUSY_MARK:345` `DREAM_NOT_STARTED_MARK:346` `dreamAnswerKind:349` `UPDATE_NOTHING_MARK:367` `UPDATE_PARTIAL_MARK:368` `UPDATE_NOT_FOUND_MARK:369` `UPDATE_NOOP_PREFIX:373` `UPDATE_MISSING_TEXT:376` `updateAnswerKind:379` `REMEMBER_LEVEL_FALLBACK_MARK:401` `REMEMBER_DROPPED_MARK:402` `REMEMBER_MERGED_MARK:403` `rememberAnswerKind:406` `SEARCH_LEVEL_NONE_MARK:427` `SEARCH_LEVEL_PARTIAL_MARK:428` `SEARCH_SCOPE_ONLY_MARK:429` `SEARCH_NO_REPLY_MARK:430` `SEARCH_EMPTY_LIB_MARK:445` `SEARCH_NO_SUCH_WORD_MARK:446` `SEARCH_NOT_RANKED_MARK:447` `SEARCH_STATUS_NONE_MARK:453` `SEARCH_MODE_BAD_MARK:454` `searchAnswerKind:457` `READ_AMBIGUOUS_MARK:486` `READ_NOT_FOUND_MARK:487` `READ_NO_REPLY_MARK:488` `readAnswerKind:491` `SLOT_KEYS:517` |
| `lib/macro/cost.js` | 12.0 | `recordCall:70` `costScope:139` `readCost:171` `costReport:267` `withCost:272` |
| `lib/macro/dreamledger.js` | 84.2 | `workspaceOfExec:21` `supersedeCommandOf:747` `hiddenToken:759` `readDreamPanel:1229` |
| `lib/macro/evidence.js` | 4.3 | `evidenceOn:17` `degreesOf:25` `degreeFor:48` `fetchDegrees:71` |
| `lib/macro/experience-inbox.js` | 10.4 | `INBOX_MAX_PENDING:7` `INBOX_MAX_ENTRIES:8` `INBOX_EXCERPT_MAX:9` `EXPERIENCE_KINDS:10` `classifyExperience:27` `experienceInboxPath:58` `readExperienceInbox:93` `offerExperience:100` `decideExperience:126` `createExperienceInbox:143` |
| `lib/macro/expiry.js` | 26.6 | `expiryOn:24` `parseExpiryHint:239` `inferExpiry:245` `expiryOf:269` `expiryClockOf:282` `expiryStateOf:308` `expiryDateOf:321` `expiryNote:332` `saveExpiry:359` `clearExpiry:377` `readExpiry:392` `readExpiries:449` `expiryNoteFor:484` `restoreExpirySnapshot:494` `expiryAfterWrite:521` |
| `lib/macro/facade.js` | 4.2 | `createFacade:15` `wrapPlugin:127` |
| `lib/macro/fakesites.js` | 4.9 | `EMPTY_DB_WAL_BYTES:15` `judgeEmptyDb:22` `judgeVersionDrift:45` `judgeConfigStale:65` `judgeMcpWorkspace:85` |
| `lib/macro/fusion.js` | 10.6 | `RRF_K:10` `graphNodesOf:29` `uidOf:65` `fuseRanked:85` `routeOf:156` `fusedText:173` |
| `lib/macro/graphfilter.js` | 7.0 | `GRAPH_FILTER_KEYS:21` `GRAPH_LEVELS:24` `graphFiltersOf:38` `projectCoversAny:70` `filterGraphNodes:91` `graphFilterNote:137` |
| `lib/macro/injectbudget.js` | 13.4 | `runtimeInjectBudgetLinkError:75` `readInjectionBudgetPanel:90` `setInjectionBudget:146` `injectBudgetDreamReport:242` |
| `lib/macro/injectledger.js` | 57.9 | `parseInjectLog:182` `readInjectPanel:474` |
| `lib/macro/ledgerroute.js` | 5.3 | `installLedgerRoute:73` |
| `lib/macro/leverage.js` | 15.2 | `LEVERAGE_WINDOW_DEF:27` `leverageRows:68` `readLeveragePanel:176` |
| `lib/macro/linkflow.js` | 35.5 | `LINK_NOTE:17` `LINKS_SCHEMA:20` `linkArgs:46` `normalizeLinks:82` `linkDropNote:92` `saysMissing:124` `LINK_AMBIGUOUS_LINE:137` `LINK_UNAVAILABLE_LINE:139` `LINK_MISSING_LINE:141` `LINK_HIDDEN_LINE:145` `FLUSH_LINKS_BUDGET_MS:155` `FLUSH_LINKS_LIMIT:156` `FLUSH_NOW_BUDGET_MS:157` `FLUSH_NOW_LIMIT:158` `POLL_STEP_MS:161` `createLinkFlow:168` |
| `lib/macro/links.js` | 37.5 | `PENDING_REASONS:30` `REASON_ORDER:44` `reasonCounts:53` `PENDING_MAX:68` `PENDING_FULL_TEXT:70` `PENDING_TTL_MS:72` `MISSING_GRACE_MS:87` `belongsToWorkspace:110` `hiddenPendingCount:121` `readPending:128` `pendingQueueFailText:226` `queuePendingEx:236` `queuePending:263` `dropPendingEx:268` `dropPending:289` `pendingCount:293` `MIN_STEP_MS:312` `LINK_CALL_MS:323` `LINKS_PER_WRITE:333` `LINK_BATCH_MS:341` `isTimedOut:347` `describeMs:355` `withBudget:364` `flushPending:391` `pendingReport:504` `isLinkedText:584` `isSelfPairText:595` `saysMissingNodes:605` `isNotReady:619` `planFixDebts:656` `retargetPendingEx:683` `retargetPending:747` `dropDeadPendingEx:752` `dropDeadPending:763` |
| `lib/macro/list.js` | 22.5 | `LIST_LEVELS:24` `LIST_SORTS:25` `LIST_STATUSES:26` `LIST_DEFAULT_LIMIT:28` `LIST_MAX_LIMIT:29` `LIST_MAX_OFFSET:30` `LIST_PREVIEW_DEFAULT:31` `LIST_PREVIEW_MAX:32` `listPage:169` `libraryCounts:292` `renderListPage:381` `runList:410` `listModeNotes:415` |
| `lib/macro/neighbor.js` | 62.6 | `NEIGHBOR_DEFAULT_MAX:25` `NEIGHBOR_DEFAULT_CHARS:27` `NEIGHBOR_MIN_QUERY:29` `NEIGHBOR_SEEN_MAX:31` `NEIGHBOR_SCAN_MAX:33` `NEIGHBOR_OFFTOPIC_KEEP:45` `NEIGHBOR_OFFTOPIC_SCORE:53` `NEIGHBOR_MIN_SCORE:60` `NEIGHBOR_TAIL_RESERVE:73` `NEIGHBOR_UNRELATED_MARK:79` `NEIGHBOR_SUSPECT_TURNS:92` `NEIGHBOR_SUSPECT_MAX:94` `NEIGHBOR_SUSPECT_DECAY:101` `NEIGHBOR_FIX_MAX:107` `NEIGHBOR_FIX_KEEP_DAYS:113` `NEIGHBOR_TURN_MAX_CHARS:123` `NEIGHBOR_TURN_MIN_BLOCK:131` `NEIGHBOR_SOLO_EDGE_SCORE:141` `appendNeighborLog:155` `neighborSourceIdOf:173` `readSuspectLedger:186` `hasSuspectEdge:237` `clearSuspectEdge:256` `readNeighborFixLedger:282` `recordNeighborFix:348` `readNeighborFixes:374` `dropNeighborFix:392` `readSuspectPanel:421` `NEIGHBOR_TOOL:515` `NEIGHBOR_SOURCE_KIND:517` `neighborQueryOf:525` `neighborTokens:558` `injectedIdsOf:597` `injectedCharsOf:629` `neighborBlockOf:694` `createNeighborInjector:873` |
| `lib/macro/panel.js` | 5.5 | `PANEL_BRAND:18` `panelHead:21` `panelText:28` `stripHead:39` `limitOf:59` `CARD_DETAIL_MAX:96` `cardTitle:98` |
| `lib/macro/patterns.js` | 5.4 | `PATTERN_PREFIX:9` `PATTERN_KEY_RE:10` `PATTERN_CANDIDATE_ROWS:11` `PATTERN_CANDIDATE_TASKS:12` `normalizePatternKey:15` `patternKeywordOf:23` `patternKeysOfKeywords:28` `collectPatternStats:45` `isPatternCandidate:100` `patternProgressNote:105` |
| `lib/macro/platform.js` | 9.1 | `PLATFORMS:27` `currentPlatform:35` `pathFor:44` `isWindows:48` `isMac:53` `isLinux:58` `currentArch:63` `udsMaxPathBytes:71` `normalizePathNFC:80` `browserOpenSpec:88` `macGuiPath:104` `platformName:129` `SAMPLE_HOME:140` `homeFor:150` `defaultDshHome:163` `resolveMacroHome:174` `resolveMemoryHome:186` `HOME_HINT:191` `hostFacts:197` |
| `lib/macro/portability.js` | 52.2 | `LEVELS:38` `portableDbPath:96` `nebulaDbPath:107` `splitLevelsArg:119` `collectEntries:236` `normalizeEntry:280` `readLinkRows:312` `parseNodeId:347` `workspaceKeyOf:357` `attachLinks:392` `entryToLine:421` `toJsonl:431` `humanTime:438` `toMarkdown:449` `cardIinOk:506` `luhnOk:522` `cnIdOk:540` `scanSensitive:566` `sensitiveReport:596` `importStamp:610` `parseJsonl:618` `importJsonl:843` `restoreLinks:1046` `exportMemories:1132` `writeExportFile:1177` `readImportFile:1197` |
| `lib/macro/precomputed.js` | 16.6 | `hiddenSignature:68` `precomputedMode:77` `precomputedFile:82` `precomputedRuntime:134` `precomputedKey:176` `precomputedWatermark:227` `precomputedValid:241` `precomputedLookup:288` `precomputedBump:306` `precomputedStore:332` `PRECOMPUTED_HIT_THRESHOLD:388` `PRECOMPUTED_WINDOW_MS:389` |
| `lib/macro/project-briefs.js` | 17.9 | `PAGE_MAX_CLAIMS:14` `PAGE_MAX_CITES:15` `PAGE_KEY_MAX:16` `PAGE_TEXT_MAX:17` `PAGE_TITLE_MAX:18` `PAGE_TOPIC_MAX:19` `PAGE_PROJECT_MAX:20` `PAGE_REASON_MAX:21` `classifyPageClaims:101` `listProjectPages:149` `readProjectPage:170` `saveProjectPage:197` `rollbackProjectPage:268` `projectPagesNote:295` `formatProjectPage:308` |
| `lib/macro/project-registry.js` | 41.7 | `PROJECT_REGISTRY_FILE:25` `PROJECT_REGISTRY_VERSION:26` `PROJECT_ALIAS_MAX:27` `projectVariantKey:38` `isGlobalProjectName:51` `projectPathBareName:61` `projectRegistryPath:72` `readProjectRegistry:94` `writeProjectRegistry:165` `resolveProjectName:202` `expandProjectFilter:222` `projectGroups:279` `projectRepairPlan:472` `applyProjectRepair:749` `projectRepairText:827` `projectRepairSummary:925` `canonicalizeProjectField:933` `projectCanonicalNote:960` |
| `lib/macro/projectprofile.js` | 21.8 | `PROFILE_MAX_CHARS:19` `PROFILE_GROUP_ORDER:22` `profileHead:45` `versionsIn:92` `releaseVersions:285` `buildProjectProfile:308` |
| `lib/macro/projects.js` | 22.3 | `PROJECT_INDEX_LEVELS:25` `PROJECT_INDEX_LIMIT:28` `splitProjectNames:31` `projectAnchor:78` `projectAnchorLine:89` `canonicalProjectName:121` `storedProjectNames:131` `projectIndex:177` `suggestProjects:268` `projectIndexText:297` `projectScopeText:344` `projectAliasNote:384` `projectSuggestionText:421` `projectSearchMissText:448` |
| `lib/macro/prompt.js` | 8.7 | `GUIDE_NAME:11` `GUIDE_ORDER:12` `GUIDE_MAX_CHARS:22` `GUIDE_MIN_HEADROOM:24` `GUIDE_TAIL_MARK:26` `GUIDE_TEXT:28` `NAV_TEXT:48` `guideBudget:74` `clampGuide:105` `buildFullGuide:122` |
| `lib/macro/provenance.js` | 8.0 | `provenanceOf:66` `provenanceNote:133` |
| `lib/macro/reclaim.js` | 14.9 | `SESSIONS_DIR:26` `SESSIONS_ARCHIVE_DIR:28` `SESSIONS_KEEP_DAYS:30` `SESSIONS_MAX_FILES:32` `SESSIONS_PROTECT_MS:34` `assertDirectoryChain:48` `sessionsRoot:84` `stampText:92` `sessionsArchiveRoot:104` `planSessionPrune:130` `applySessionPrune:220` `reclaimText:322` |
| `lib/macro/redact.js` | 9.6 | `REDACT_MODES:17` `REDACT_TOOLS:23` `REDACT_RULE_COUNT:69` `scanSecrets:82` `redactText:114` `maybeRedact:169` `redactOutput:179` |
| `lib/macro/render.js` | 1.1 | `errText:9` `renderToolText:15` |
| `lib/macro/revisions.js` | 21.0 | `dropPrivateEraHistory:106` `resyncValidityCurrent:139` `currentRow:172` `applyPatches:238` `appendTo:263` `shrinkGuard:275` `REWRITE_MIN:295` `rewriteGuard:297` `saveRevision:312` `revisionCount:378` `listRevisions:390` `revisionRecord:414` `revisionContent:435` `revisionNote:447` |
| `lib/macro/secret.js` | 6.9 | `secretKindLabel:71` `recordSecretHits:87` `secretNote:111` `importSecretNote:139` |
| `lib/macro/shared.js` | 8.3 | `LEVELS:10` `PROJECT_SUBCATEGORIES:15` `TEXT_OUT:21` `hiddenHit:30` `shapeOf:52` `shapeArgError:60` `boolArg:74` `safeJson:86` `pick:95` `countParam:117` `neighborSection:150` `neighborGapNote:164` |
| `lib/macro/shortid.js` | 5.2 | `SHORT_ID_MIN:28` `shortIdsOf:39` `shortenId:85` |
| `lib/macro/slots.js` | 13.1 | `clausesOf:66` `timeOnlyOf:74` `timeInOf:82` `conclusionOf:88` `slotsOf:105` `SLOT_LABELS:159` `slotsLineOf:167` `saveSlots:194` `deleteSlots:223` `readSlots:239` `slotsNote:291` |
| `lib/macro/snapshot.js` | 57.5 | `liveStoragePath:46` `sqliteAvailable:85` `sqliteReason:90` `SNAPSHOT_KEEP:103` `SNAPSHOT_GAP_MS:105` `stampOf:112` `snapshotDir:128` `listSnapshots:164` `pruneSnapshots:191` `dataMtimeOf:212` `takeSnapshot:246` `VERSION_KEEP:337` `versionDir:340` `listVersionArchives:389` `pluginVersion:435` `archiveVersion:450` `humanBytes:530` `restoreHint:546` `SNAPSHOT_LEVELS:582` `openReadOnly:585` `withReadOnly:628` `readShape:646` `shapeDiff:684` `pickSnapshot:703` `compareWithLive:746` `pickByStamp:869` `restorePlan:898` `restoreMissingNote:995` `levelTally:1004` `compareLines:1024` `snapshotScope:1081` `humanStamp:1090` `readSnapshotPanel:1110` `createSnapshotGuard:1227` |
| `lib/macro/spend.js` | 17.5 | `WASTE_MIN_HITS:36` `readSpend:119` `readSpendPanel:199` |
| `lib/macro/store.js` | 14.8 | `macroHome:31` `normalizePathText:49` `dirKeyOf:76` `legacyDirKeyOf:81` `adoptLegacyDir:86` `adoptLegacyFile:99` `ledgerPath:119` `pendingPath:124` `neighborSeenPath:138` `neighborSuspectPath:162` `neighborFixesPath:177` `NEIGHBOR_SEEN_MAX_IDS:190` `pruneNeighborSeen:207` `readJsonlDetail:271` `readJsonl:306` `appendJsonlDetail:315` `appendJsonl:321` |
| `lib/macro/supersede.js` | 26.8 | `SUPERSEDE_ROWS:21` `SUPERSEDE_MAX:22` `SUPERSEDE_SIM:23` `SUPERSEDE_REPEAT:24` `tokensOf:46` `conflictOf:192` `supersedeMode:236` `autoSupersedeVerdict:268` `partitionAutoSupersede:310` `supersedeHoldNote:329` `shortenerFor:347` `conflictCandidatesOf:359` `supersedeSuggestNote:408` `supersedeApplyLead:421` `DUP_HEAD:440` `DUP_TITLE:443` `duplicateCandidatesOf:453` `supersedeAdvice:493` |
| `lib/macro/tokencost.js` | 5.4 | `COST_SHOW_MIN:24` `COST_HINT_MIN:27` `BUDGET_MIN:30` `estTokens:33` `fmtTokens:41` `budgetOf:56` `costSentence:93` `readCostTail:102` |
| `lib/macro/tools.js` | 6.9 | `createUnifiedTools:123` `createAliasTools:144` |
| `lib/macro/topicpages.js` | 14.2 | `TOPIC_MIN_SHARED_KEYWORDS:30` `TOPIC_MIN_MEMBERS:31` `TOPIC_MIN_GRAPH_LINKS:32` `TOPIC_PAGE_MEMBER_MAX:41` `TOPIC_TITLE_MAX:43` `TOPIC_SUMMARY_MAX:45` `topicPagesMode:48` `keywordsOf:65` `topicRowsOf:114` `sharedKeywords:139` `buildTopicPages:162` `pageBytesOf:273` `coveredBytesOf:283` `inflateRatioOf:296` `topicNavOf:306` |
| `lib/macro/tree.js` | 8.5 | `treeOf:48` `treeNote:155` |
| `lib/macro/version-recall.js` | 10.2 | `planVersionRecall:32` `versionAllowsExpand:53` `versionSearchArgs:59` `combineVersionHits:73` `versionEvidence:87` `versionKnownProjects:91` `orderVersionHits:100` |
| `lib/macro/visibility.js` | 7.8 | `ownerStoreFor:59` `recordOwnerFor:76` `inheritOwnerFor:95` `touchOwnerFor:117` `visibilityFor:133` `withVisibility:167` `hiddenHit:183` |
| `lib/macro/vocab.js` | 11.3 | `VOCAB_LEVELS:20` `VOCAB_INDEX_LIMIT:23` `MIN_SUGGEST_SCORE:30` `keywordsOf:41` `cleanTerm:59` `termScore:128` `vocabIndex:162` `suggestTerms:247` `termMissText:273` |
| `lib/macro/why.js` | 16.5 | `buildWhy:168` |
| `lib/mcp/server.js` | 8.2 | `serveStdio:43` |
| `lib/mcp/stdio.js` | 5.5 | `versionOf:27` `workspaceOf:37` `startMcp:62` `main:119` |
| `lib/rerank/download.js` | 3.5 | `FILES:19` `CJK_REPO:28` `CJK_FILES:29` `downloadModel:62` |
| `lib/rerank/provider.js` | 29.8 | `defaultModelDir:29` `sharedModelRoot:46` `modelCandidates:58` `resolveModelDir:70` `defaultCjkModelDir:81` `cjkModelCandidates:90` `resolveCjkModelDir:100` `textModeOf:113` `pairText:121` `skipReasonOf:162` `pickRerankLang:180` `createRerank:186` `RERANK_DEPTH_FACTOR:559` `capRerankHits:560` |
| `lib/rerank/runtime.js` | 10.3 | `MODEL_FILES:18` `SP_MODEL_FILES:27` `tokenizerKindOf:34` `modelFilePathOf:45` `modelFilesOf:58` `modelReady:61` `loadRuntimeBinding:85` `openRuntime:138` |
| `lib/rerank/tokenizer.js` | 6.9 | `WordPieceTokenizer:109` |
| `lib/ui/page.js` | 21.9 | `PAGE_HTML:11` |
| `lib/ui/server.js` | 10.5 | `startUi:95` |

## 4. 工具面（memory_* 注册点）

| 工具 | 位置 |
| --- | --- |
| `memory_admin` | `lib/macro/defs/admin.js:756` |
| `memory_audit` | `lib/macro/defs/audit.js:1026` |
| `memory_dream` | `lib/macro/defs/dream.js:48` |
| `memory_graph` | `lib/macro/defs/graph.js:104` |
| `memory_link` | `lib/macro/defs/link.js:301` |
| `memory_project` | `lib/macro/defs/project.js:415` |
| `memory_read` | `lib/macro/defs/read.js:185` |
| `memory_remember` | `lib/macro/defs/remember.js:640` |
| `memory_search` | `lib/macro/defs/search.js:1901` |
| `memory_update` | `lib/macro/defs/update.js:101` |

## 5. HTTP 路由面

| 提供方 | 方法 | 路由 | 注册点 |
| --- | --- | --- | --- |
| nebula | POST | `/unlock` | `vendor/dsh-memory-nebula/lib/host/http.js:728` |
| nebula | GET | `/diagnostics` | `vendor/dsh-memory-nebula/lib/host/http.js:833` |
| nebula | GET | `/progress` | `vendor/dsh-memory-nebula/lib/host/http.js:866` |
| nebula | GET | `/ping` | `vendor/dsh-memory-nebula/lib/host/http.js:880` |
| nebula | GET | `/graph` | `vendor/dsh-memory-nebula/lib/host/http.js:900` |
| nebula | GET | `/node` | `vendor/dsh-memory-nebula/lib/host/http.js:943` |
| nebula | GET | `/recall` | `vendor/dsh-memory-nebula/lib/host/http.js:957` |
| nebula | GET | `/path` | `vendor/dsh-memory-nebula/lib/host/http.js:976` |
| nebula | GET | `/overview` | `vendor/dsh-memory-nebula/lib/host/http.js:990` |
| nebula | GET | `/project` | `vendor/dsh-memory-nebula/lib/host/http.js:998` |
| nebula | GET | `/hygiene` | `vendor/dsh-memory-nebula/lib/host/http.js:1006` |
| nebula | GET | `/mutes` | `vendor/dsh-memory-nebula/lib/host/http.js:1013` |
| nebula | GET | `/star/regions` | `vendor/dsh-memory-nebula/lib/host/http.js:1019` |
| nebula | GET | `/events` | `vendor/dsh-memory-nebula/lib/host/http.js:1025` |
| nebula | POST | `/link` | `vendor/dsh-memory-nebula/lib/host/http.js:1046` |
| nebula | POST | `/unlink` | `vendor/dsh-memory-nebula/lib/host/http.js:1055` |
| nebula | POST | `/mute` | `vendor/dsh-memory-nebula/lib/host/http.js:1063` |
| nebula | POST | `/unmute` | `vendor/dsh-memory-nebula/lib/host/http.js:1072` |
| nebula | GET | `/bridge` | `vendor/dsh-memory-nebula/lib/host/http.js:1083` |
| nebula | GET | `/sources` | `vendor/dsh-memory-nebula/lib/host/http.js:1115` |
| nebula | POST | `/ingest` | `vendor/dsh-memory-nebula/lib/host/http.js:1119` |
| nebula | GET | `/ledger` | `vendor/dsh-memory-nebula/lib/host/http.js:1140` |
| nebula | GET | `/export` | `vendor/dsh-memory-nebula/lib/host/http.js:1147` |
| nebula | GET | `/share` | `vendor/dsh-memory-nebula/lib/host/http.js:1159` |
| nebula | POST | `/refresh` | `vendor/dsh-memory-nebula/lib/host/http.js:1189` |
| nebula | GET | `/blueprint/templates` | `vendor/dsh-memory-nebula/lib/host/http.js:1226` |
| nebula | POST | `/blueprint/from-template` | `vendor/dsh-memory-nebula/lib/host/http.js:1230` |
| nebula | GET | `/blueprint/trash` | `vendor/dsh-memory-nebula/lib/host/http.js:1237` |
| nebula | POST | `/blueprint/node` | `vendor/dsh-memory-nebula/lib/host/http.js:1265` |
| nebula | POST | `/blueprint/restore` | `vendor/dsh-memory-nebula/lib/host/http.js:1277` |
| nebula | GET | `/blueprint/preview` | `vendor/dsh-memory-nebula/lib/host/http.js:1285` |
| nebula | GET | `/blueprint/export` | `vendor/dsh-memory-nebula/lib/host/http.js:1291` |
| nebula | POST | `/blueprint/import` | `vendor/dsh-memory-nebula/lib/host/http.js:1297` |
| nebula | POST | `/blueprint/duplicate` | `vendor/dsh-memory-nebula/lib/host/http.js:1304` |
| nebula | POST | `/blueprint/reorder` | `vendor/dsh-memory-nebula/lib/host/http.js:1312` |
| nebula | GET | `/blueprint/candidates` | `vendor/dsh-memory-nebula/lib/host/http.js:1321` |
| nebula | POST | `/blueprint/adopt` | `vendor/dsh-memory-nebula/lib/host/http.js:1335` |
| nebula | GET | `/blueprint/publishes` | `vendor/dsh-memory-nebula/lib/host/http.js:1343` |
| nebula | POST | `/blueprint/rollback` | `vendor/dsh-memory-nebula/lib/host/http.js:1352` |
| nebula | POST | `/blueprint/publish` | `vendor/dsh-memory-nebula/lib/host/http.js:1364` |

## 6. 数据模型（CREATE TABLE 事实）

| 文件 | 角色 | 表（名称:行号） |
| --- | --- | --- |
| `vendor/meow-memory/lib/index.js` | meow 七层记忆库与工具实现 | soul:586 · user:587 · project:588 · fact:591 · lesson:593 · topic:596 · rules:599 · dream_log:754 · windows:763 · dream_meta:774 · dream_skip:778 · <REVISION_EXPIRY_TABLE>:11475 · <REVISION_TABLE>:11519 · <VALIDITY_TABLE>:11592 |
| `vendor/dsh-memory-nebula/lib/host/store.js` | nebula 只读索引 sidecar | links:38 · meta:46 · cache:50 · events:55 · mutes:62 · blueprints:69 · blueprint_nodes:79 · blueprint_publishes:98 · star_regions:109 |

## 7. 前端与产物

| 文件 | KB | 说明 |
| --- | --- | --- |
| `lib/client.js` | 260.3 | 由 `build.mjs` 拼接生成，禁止手改 |
| `vendor/dsh-memory-nebula/lib/web/app.js` | 220.3 | 星图单页应用（同源 iframe） |
| `vendor/dsh-memory-nebula/lib/web/api.js` | 18.6 | 前端 API 封装（写操作受 snapshotNo 拦截） |

## 8. 验证面

- 探针：`tools/probe-*.mjs` 共 236 支；全量入口 `node tools/check-all.mjs`，判据源 `tools/criteria.mjs`。
- 构建：`node build.mjs` 生成 `lib/client.js`；`node tools/build-dual.mjs`、`node tools/build-sea.mjs` 负责发行包。
- 同步：`node tools/sync-trees.mjs`（工作树 ↔ 实装目录，`--apply` 才写）。

## 9. 文档面

| 文档 | KB |
| --- | --- |
| `docs/ARCHITECTURE.md` | 29.4 |
| `docs/BENCH-ZH.md` | 19.8 |
| `docs/BLUEPRINT.md` | 14.3 |
| `docs/CHANGELOG.md` | 1463.4 |
| `docs/CLAIMS-MATRIX.md` | 8.1 |
| `docs/CONTRIBUTING.md` | 7.1 |
| `docs/DECISIONS.md` | 25.0 |
| `docs/DEVELOPMENT.md` | 14.0 |
| `docs/EVAL-CLAIMS.md` | 518.4 |
| `docs/GLOSSARY.md` | 16.7 |
| `docs/INTERNAL.md` | 3215.8 |
| `docs/INTRO.md` | 9.7 |
| `docs/LIFECYCLE.md` | 2.3 |
| `docs/MAC.md` | 12.2 |
| `docs/NEBULA-UI-CONSTRAINTS.md` | 10.9 |
| `docs/ONBOARDING.md` | 7.8 |
| `docs/OPERATIONS.md` | 13.3 |
| `docs/PLAN-0.6.md` | 194.1 |
| `docs/READINGS.md` | 29.6 |
| `docs/README.md` | 7.1 |
| `docs/RECALL-SCHEMA.md` | 10.9 |
| `docs/REJECTED.md` | 11.1 |
| `docs/RELEASE.md` | 16.1 |
| `docs/SECURITY.md` | 10.2 |
| `docs/TESTING.md` | 10.9 |
