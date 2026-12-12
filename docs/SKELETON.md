# SKELETON · 项目骨架索引

> 本文件由 `node tools/skeleton.mjs` 从源码扫描生成，**不要手改**。
> 校验：`node tools/skeleton.mjs --check`（代码与文档不同步时 exit 1）。

- 包名 / 版本：`dsh-macro-memory` @ `0.64.0`
- 入口：`lib/index.js`
- 规模：lib 84 个 JS 文件 · vendor 53 个 · docs 41 份 · 探针 151 支

## 1. 发布面

| 键 | 值 |
| --- | --- |
| exports | `.` `./core` `./mcp` `./cli` `./ui` `./client` `./dsh` `./cordis.patch.yml` `./package.json` |
| bin | `macro-memory` → `./bin/macro-memory.mjs` `dsh-macro-memory` → `./bin/macro-memory.mjs` |
| scripts | `build:client` `verify` `probe` `dual` `pack:dual` `probe:core` `mcp` `doctor` `sea` `pack:sea` `formula` `ci` |
| files | `bin` `lib` `vendor` `docs/images` `docs/MAC.md` `docs/CHANGELOG.md` `cordis.patch.yml` `README.md` |

## 2. 目录分层

| 目录 | 文件数 | 体量 |
| --- | --- | --- |
| `lib` | 2 | 310.3 KB |
| `lib/core` | 15 | 149.3 KB |
| `lib/dense` | 1 | 5.5 KB |
| `lib/macro` | 58 | 995.9 KB |
| `lib/mcp` | 2 | 13.1 KB |
| `lib/rerank` | 4 | 49.5 KB |
| `lib/ui` | 2 | 26.4 KB |
| `vendor/cosmokit` | 1 | 16.8 KB |
| `vendor/dsh-memory-nebula` | 48 | 1281.7 KB |
| `vendor/meow-memory` | 2 | 1157.6 KB |
| `vendor/schemastery` | 2 | 45.9 KB |

## 3. 模块清单（lib/**，导出名:行号）

| 文件 | KB | 导出 |
| --- | --- | --- |
| `lib/client.js` | 260.3 | — |
| `lib/core/agents-file.js` | 4.8 | `DEFAULT_TARGETS:15` `resolveTargets:18` `applyBlock:76` `removeBlock:99` `inspectBlock:114` |
| `lib/core/breadcrumb.js` | 6.6 | `BREADCRUMB_REL:25` `BREADCRUMB_CAP:26` `HEARTBEAT_MS:27` `breadcrumbFile:36` `makeBreadcrumbs:55` |
| `lib/core/client.js` | 20.8 | `SERVE_FILE:26` `PENDING_FILE:28` `DEDUP_WINDOW:34` `DEAD_FILE:38` `serveFilePath:45` `pendingFilePath:49` `readServeInfo:54` `writeServeInfo:67` `removeServeInfo:97` `makeRequestId:109` `request:146` `discover:180` `enqueuePending:215` `readPending:230` `rewritePending:239` `pendingCount:254` `appendDeadLetter:262` `readOnlyOfflineText:276` `flushPending:294` `modeNote:357` `offlineText:362` `backlogText:376` `sharedCall:390` |
| `lib/core/config.js` | 6.1 | `CONFIG_VERSION:21` `defaultConfig:24` `loadConfig:64` `mergeConfig:84` `writeConfigFile:103` `saveConfig:126` |
| `lib/core/daemon.js` | 15.4 | `MAC_LABEL:20` `LINUX_SERVICE:21` `WIN_TASK_NAME:22` `WIN_LEGACY_TASK_NAME:24` `winTaskName:30` `daemonSpec:142` `installDaemon:257` `uninstallDaemon:311` `daemonStatus:389` |
| `lib/core/engine.js` | 24.3 | `DEFAULT_TOOL_WAIT_MS:36` `CORE_NAME:39` `makeExec:48` `createMacroEngine:99` |
| `lib/core/fence.js` | 7.8 | `FENCE_BEGIN:14` `FENCE_END:15` `FENCE_VERSION:16` `detectEol:29` `renderBlock:38` `locateAll:57` `locate:84` `spliceBlock:93` `stripBlock:152` `looksEmpty:163` |
| `lib/core/index.js` | 2.6 | — |
| `lib/core/migrate.js` | 3.3 | `SCHEMA_VERSION:16` `readSchemaVersion:26` `stampSchema:40` `checkSchema:53` `schemaRefusalText:62` |
| `lib/core/mini-host.js` | 10.3 | `createMiniHost:62` |
| `lib/core/owner.js` | 15.6 | `SCOPES:17` `DEFAULT_SCOPE_BY_LEVEL:20` `defaultScopeOf:51` `normalizeScope:56` `createOwnerStore:65` `tagOwners:284` `labelOf:326` `buildVisibility:347` |
| `lib/core/paths.js` | 3.9 | `APP_DIR_NAME:20` `defaultDataDir:32` `resolveDataDir:54` `dbDirOf:61` `detectHomeDir:82` `CONFIG_FILE:95` |
| `lib/core/serve.js` | 17.3 | `startServe:75` `serveStats:441` |
| `lib/core/trust.js` | 8.1 | `CREATION_IGNORE:35` `CREATION_PREFIX:52` `isCreationArtifact:55` `normalizeWorkspacePath:66` `markersDirOf:74` `markerPathOf:78` `readTrustMarker:84` `isTrusted:94` `trustWorkspace:100` `untrustWorkspace:114` `listTrusted:124` `ensureTrust:156` |
| `lib/dense/provision.js` | 5.5 | `DENSE_REPO:24` `DENSE_FILES:31` `denseModelReady:40` `pickDenseDir:58` `provisionDense:95` |
| `lib/index.js` | 50.0 | `name:46` `version:47` `inject:48` `parseCjkWeight:51` `MACRO_DEFAULTS:60` `isVolatileRef:310` `readConfigRoot:318` `Config:341` `resolveConfig:432` `apply:459` |
| `lib/macro/ambient.js` | 14.6 | `AMBIENT_NAME:27` `AMBIENT_ORDER:29` `AMBIENT_MAX_CHARS:31` `AMBIENT_MAX_CHARS_HARD:38` `AMBIENT_TTL_MS:40` `AMBIENT_RULE_MAX:42` `AMBIENT_RULE_CHARS:44` `AMBIENT_PROJECT_MAX:46` `AMBIENT_TODO_MAX:48` `AMBIENT_TODO_CHARS:49` `AMBIENT_TODO_FRESH_DAYS:51` `AMBIENT_TAIL_MARK:53` `AMBIENT_WIDE_CHARS:61` `ambientAllowed:73` `ambientEnabledOf:114` `ambientCharsOf:119` `buildAmbient:154` `createAmbient:250` |
| `lib/macro/brand.js` | 4.0 | `BRAND_MAP:13` `brandText:33` `nameHints:44` `ORIGINAL_MARK:50` `withNameHints:61` `brandDeep:73` |
| `lib/macro/bridge.js` | 7.1 | `DEFAULT_TOOL_WAIT_MS:28` `CONTENT_TOOLS:31` `createBridge:43` |
| `lib/macro/chain.js` | 10.9 | `SUPERSEDE_MARK:35` `shortId:57` `prefixState:65` `headMatch:85` `supersededBy:97` `successionOf:114` `successionNote:182` |
| `lib/macro/contract.js` | 29.7 | `NODE_MISSING_MARK:66` `LINKED_MARK:69` `MISSING_PAIR_MARK:72` `SELF_PAIR_MARK:75` `NOT_READY_MARK:78` `PATH_MISSING_NODES_MARK:96` `PATH_NOT_IN_GRAPH_MARK:97` `PATH_UNRELATED_MARK:98` `PATH_ENGINE_STALE_MARK:99` `PATH_EMPTY_GRAPH_MARK:104` `pathAnswerKind:116` `RECALL_EMPTY_GRAPH_MARK:141` `RECALL_NO_MATCH_MARK:142` `recallAnswerKind:150` `HYGIENE_EMPTY_GRAPH_MARK:167` `hygieneAnswerKind:174` `STATS_EMPTY_GRAPH_MARK:191` `statsAnswerKind:198` `INSPECT_EMPTY_GRAPH_MARK:221` `INSPECT_NOT_FOUND_MARK:222` `inspectAnswerKind:225` `SOURCES_EMPTY_MARK:246` `sourcesAnswerKind:249` `BRIDGE_EMPTY_MARK:266` `BRIDGE_NOT_EMPTY_MEMORY_MARK:267` `bridgeAnswerKind:270` `SIMILAR_NOT_COMPUTED_MARK:292` `SIMILAR_NONE_MARK:293` `SIMILAR_AMBIGUOUS_MARK:295` `SIMILAR_NOT_FOUND_MARK:296` `similarAnswerKind:299` `PROJECT_NAME_NOT_FOUND_MARK:321` `PROJECT_OTHER_LAYERS_MARK:322` `PROJECT_TRULY_EMPTY_MARK:323` `projectAnswerKind:326` `DREAM_NOTHING_MARK:344` `DREAM_BUSY_MARK:345` `DREAM_NOT_STARTED_MARK:346` `dreamAnswerKind:349` `UPDATE_NOTHING_MARK:367` `UPDATE_PARTIAL_MARK:368` `UPDATE_NOT_FOUND_MARK:369` `UPDATE_NOOP_PREFIX:373` `UPDATE_MISSING_TEXT:376` `updateAnswerKind:379` `REMEMBER_LEVEL_FALLBACK_MARK:401` `REMEMBER_DROPPED_MARK:402` `REMEMBER_MERGED_MARK:403` `rememberAnswerKind:406` `SEARCH_LEVEL_NONE_MARK:427` `SEARCH_LEVEL_PARTIAL_MARK:428` `SEARCH_SCOPE_ONLY_MARK:429` `SEARCH_NO_REPLY_MARK:430` `SEARCH_EMPTY_LIB_MARK:445` `SEARCH_NO_SUCH_WORD_MARK:446` `SEARCH_NOT_RANKED_MARK:447` `searchAnswerKind:450` `READ_AMBIGUOUS_MARK:477` `READ_NOT_FOUND_MARK:478` `READ_NO_REPLY_MARK:479` `readAnswerKind:482` `SLOT_KEYS:508` |
| `lib/macro/cost.js` | 8.5 | `recordCall:19` `costScope:67` `readCost:99` `costReport:191` `withCost:196` |
| `lib/macro/dreamledger.js` | 76.8 | `workspaceOfExec:19` `readDreamPanel:1165` |
| `lib/macro/evidence.js` | 4.3 | `evidenceOn:17` `degreesOf:25` `degreeFor:48` `fetchDegrees:71` |
| `lib/macro/expiry.js` | 15.2 | `expiryOn:23` `parseExpiryHint:140` `inferExpiry:201` `expiryOf:220` `expiryStateOf:231` `expiryDateOf:245` `expiryNote:256` `saveExpiry:283` `clearExpiry:301` `readExpiry:316` `readExpiries:358` `expiryNoteFor:382` `expiryAfterWrite:390` |
| `lib/macro/facade.js` | 4.2 | `createFacade:15` `wrapPlugin:127` |
| `lib/macro/fakesites.js` | 4.9 | `EMPTY_DB_WAL_BYTES:15` `judgeEmptyDb:22` `judgeVersionDrift:45` `judgeConfigStale:65` `judgeMcpWorkspace:85` |
| `lib/macro/fusion.js` | 10.1 | `RRF_K:10` `graphNodesOf:28` `uidOf:64` `fuseRanked:84` `routeOf:155` `fusedText:172` |
| `lib/macro/graphfilter.js` | 6.3 | `GRAPH_FILTER_KEYS:20` `GRAPH_LEVELS:23` `graphFiltersOf:38` `projectCoversAny:64` `filterGraphNodes:83` `graphFilterNote:129` |
| `lib/macro/injectbudget.js` | 9.9 | `readInjectionBudgetPanel:75` `setInjectionBudget:123` `injectBudgetDreamReport:199` |
| `lib/macro/injectledger.js` | 48.1 | `parseInjectLog:181` `readInjectPanel:315` |
| `lib/macro/ledgerroute.js` | 5.3 | `installLedgerRoute:73` |
| `lib/macro/leverage.js` | 10.6 | `LEVERAGE_WINDOW_DEF:27` `leverageRows:46` `readLeveragePanel:120` |
| `lib/macro/linkflow.js` | 27.8 | `LINK_NOTE:10` `LINKS_SCHEMA:13` `linkArgs:39` `normalizeLinks:69` `linkDropNote:79` `saysMissing:109` `LINK_AMBIGUOUS_LINE:122` `LINK_UNAVAILABLE_LINE:124` `LINK_MISSING_LINE:126` `FLUSH_LINKS_BUDGET_MS:136` `FLUSH_LINKS_LIMIT:137` `FLUSH_NOW_BUDGET_MS:138` `FLUSH_NOW_LIMIT:139` `POLL_STEP_MS:142` `createLinkFlow:149` |
| `lib/macro/links.js` | 26.8 | `PENDING_REASONS:28` `REASON_ORDER:42` `reasonCounts:51` `PENDING_MAX:66` `PENDING_TTL_MS:68` `MISSING_GRACE_MS:83` `readPending:97` `queuePending:177` `dropPending:191` `pendingCount:202` `MIN_STEP_MS:221` `LINK_CALL_MS:232` `LINKS_PER_WRITE:242` `LINK_BATCH_MS:250` `isTimedOut:256` `describeMs:264` `withBudget:273` `flushPending:300` `pendingReport:398` `isLinkedText:452` `isSelfPairText:463` `saysMissingNodes:473` `isNotReady:487` `planFixDebts:524` `retargetPending:550` `dropDeadPending:564` |
| `lib/macro/list.js` | 13.9 | `LIST_LEVELS:21` `LIST_SORTS:22` `LIST_STATUSES:23` `LIST_DEFAULT_LIMIT:25` `LIST_MAX_LIMIT:26` `LIST_MAX_OFFSET:27` `LIST_PREVIEW_DEFAULT:28` `LIST_PREVIEW_MAX:29` `listPage:124` `libraryCounts:203` `renderListPage:289` `runList:316` `listModeNotes:321` |
| `lib/macro/neighbor.js` | 57.5 | `NEIGHBOR_DEFAULT_MAX:22` `NEIGHBOR_DEFAULT_CHARS:24` `NEIGHBOR_MIN_QUERY:26` `NEIGHBOR_SEEN_MAX:28` `NEIGHBOR_SCAN_MAX:30` `NEIGHBOR_OFFTOPIC_KEEP:42` `NEIGHBOR_OFFTOPIC_SCORE:50` `NEIGHBOR_MIN_SCORE:57` `NEIGHBOR_TAIL_RESERVE:70` `NEIGHBOR_UNRELATED_MARK:76` `NEIGHBOR_SUSPECT_TURNS:89` `NEIGHBOR_SUSPECT_MAX:91` `NEIGHBOR_SUSPECT_DECAY:98` `NEIGHBOR_FIX_MAX:104` `NEIGHBOR_FIX_KEEP_DAYS:110` `NEIGHBOR_TURN_MAX_CHARS:120` `NEIGHBOR_TURN_MIN_BLOCK:128` `NEIGHBOR_SOLO_EDGE_SCORE:138` `appendNeighborLog:152` `neighborSourceIdOf:174` `readSuspectLedger:187` `clearSuspectEdge:233` `readNeighborFixLedger:261` `recordNeighborFix:325` `readNeighborFixes:350` `dropNeighborFix:368` `readSuspectPanel:390` `NEIGHBOR_TOOL:457` `NEIGHBOR_SOURCE_KIND:459` `neighborQueryOf:467` `neighborTokens:500` `injectedIdsOf:539` `injectedCharsOf:571` `neighborBlockOf:621` `createNeighborInjector:800` |
| `lib/macro/panel.js` | 5.0 | `PANEL_BRAND:15` `panelHead:18` `panelText:25` `stripHead:36` `limitOf:56` `CARD_DETAIL_MAX:88` `cardTitle:90` |
| `lib/macro/platform.js` | 9.1 | `PLATFORMS:27` `currentPlatform:35` `pathFor:44` `isWindows:48` `isMac:53` `isLinux:58` `currentArch:63` `udsMaxPathBytes:71` `normalizePathNFC:80` `browserOpenSpec:88` `macGuiPath:104` `platformName:129` `SAMPLE_HOME:140` `homeFor:150` `defaultDshHome:163` `resolveMacroHome:174` `resolveMemoryHome:186` `HOME_HINT:191` `hostFacts:197` |
| `lib/macro/portability.js` | 28.8 | `LEVELS:32` `portableDbPath:79` `nebulaDbPath:90` `collectEntries:99` `normalizeEntry:126` `readLinkRows:153` `parseNodeId:188` `workspaceKeyOf:198` `attachLinks:232` `entryToLine:256` `toJsonl:266` `humanTime:273` `toMarkdown:284` `cardIinOk:341` `luhnOk:356` `cnIdOk:374` `scanSensitive:399` `sensitiveReport:429` `importStamp:443` `parseJsonl:451` `importJsonl:547` `restoreLinks:658` `exportMemories:707` `writeExportFile:735` `readImportFile:746` |
| `lib/macro/precomputed.js` | 9.5 | `precomputedMode:33` `precomputedFile:38` `precomputedKey:82` `precomputedWatermark:114` `precomputedValid:128` `precomputedLookup:157` `precomputedBump:175` `precomputedStore:201` `PRECOMPUTED_HIT_THRESHOLD:244` `PRECOMPUTED_WINDOW_MS:245` |
| `lib/macro/project-registry.js` | 29.0 | `PROJECT_REGISTRY_FILE:21` `PROJECT_REGISTRY_VERSION:22` `PROJECT_ALIAS_MAX:23` `projectVariantKey:35` `isGlobalProjectName:48` `projectPathBareName:57` `projectRegistryPath:68` `readProjectRegistry:81` `writeProjectRegistry:145` `resolveProjectName:177` `projectGroups:216` `projectRepairPlan:327` `applyProjectRepair:556` `projectRepairText:629` `projectRepairSummary:691` `canonicalizeProjectField:699` `projectCanonicalNote:726` |
| `lib/macro/projectprofile.js` | 9.9 | `PROFILE_MAX_CHARS:16` `PROFILE_GROUP_ORDER:19` `profileHead:42` `versionsIn:86` `releaseVersions:103` `buildProjectProfile:134` |
| `lib/macro/projects.js` | 17.7 | `PROJECT_INDEX_LEVELS:22` `PROJECT_INDEX_LIMIT:25` `splitProjectNames:28` `projectAnchor:77` `projectAnchorLine:88` `canonicalProjectName:120` `projectIndex:135` `suggestProjects:219` `projectIndexText:243` `projectAliasNote:295` `projectSuggestionText:324` `projectSearchMissText:349` |
| `lib/macro/prompt.js` | 8.7 | `GUIDE_NAME:9` `GUIDE_ORDER:10` `GUIDE_MAX_CHARS:20` `GUIDE_MIN_HEADROOM:22` `GUIDE_TAIL_MARK:24` `GUIDE_TEXT:26` `NAV_TEXT:47` `guideBudget:73` `clampGuide:104` `buildFullGuide:121` |
| `lib/macro/provenance.js` | 6.8 | `provenanceOf:59` `provenanceNote:116` |
| `lib/macro/reclaim.js` | 11.5 | `SESSIONS_DIR:25` `SESSIONS_ARCHIVE_DIR:27` `SESSIONS_KEEP_DAYS:29` `SESSIONS_MAX_FILES:31` `SESSIONS_PROTECT_MS:33` `sessionsRoot:42` `stampText:50` `sessionsArchiveRoot:62` `planSessionPrune:88` `applySessionPrune:168` `reclaimText:233` |
| `lib/macro/redact.js` | 7.6 | `REDACT_MODES:17` `REDACT_TOOLS:23` `REDACT_RULE_COUNT:65` `scanSecrets:78` `redactText:110` `maybeRedact:147` |
| `lib/macro/render.js` | 1.1 | `errText:9` `renderToolText:15` |
| `lib/macro/revisions.js` | 12.2 | `currentRow:60` `applyPatches:98` `appendTo:123` `shrinkGuard:135` `REWRITE_MIN:154` `rewriteGuard:156` `saveRevision:169` `revisionCount:198` `listRevisions:210` `revisionContent:231` `revisionNote:253` |
| `lib/macro/secret.js` | 5.5 | `secretKindLabel:44` `recordSecretHits:60` `secretNote:85` `importSecretNote:108` |
| `lib/macro/shared.js` | 5.2 | `LEVELS:10` `PROJECT_SUBCATEGORIES:15` `TEXT_OUT:21` `safeJson:28` `pick:37` `countParam:59` `neighborSection:88` `neighborGapNote:102` |
| `lib/macro/shortid.js` | 5.2 | `SHORT_ID_MIN:28` `shortIdsOf:39` `shortenId:85` |
| `lib/macro/slots.js` | 11.8 | `clausesOf:64` `timeOnlyOf:72` `timeInOf:80` `conclusionOf:86` `slotsOf:100` `SLOT_LABELS:152` `slotsLineOf:160` `saveSlots:187` `deleteSlots:216` `readSlots:232` `slotsNote:271` |
| `lib/macro/snapshot.js` | 44.9 | `sqliteAvailable:70` `sqliteReason:75` `SNAPSHOT_KEEP:88` `SNAPSHOT_GAP_MS:90` `stampOf:97` `snapshotDir:113` `listSnapshots:121` `pruneSnapshots:148` `takeSnapshot:184` `VERSION_KEEP:260` `versionDir:263` `listVersionArchives:268` `pluginVersion:314` `archiveVersion:329` `humanBytes:392` `restoreHint:408` `SNAPSHOT_LEVELS:444` `openReadOnly:447` `withReadOnly:490` `readShape:508` `shapeDiff:537` `pickSnapshot:556` `compareWithLive:585` `pickByStamp:673` `restorePlan:702` `levelTally:781` `compareLines:800` `snapshotScope:843` `humanStamp:852` `readSnapshotPanel:872` `createSnapshotGuard:986` |
| `lib/macro/spend.js` | 13.9 | `WASTE_MIN_HITS:33` `readSpend:84` `readSpendPanel:159` |
| `lib/macro/store.js` | 11.8 | `macroHome:30` `dirKeyOf:49` `ledgerPath:60` `pendingPath:65` `neighborSeenPath:79` `neighborSuspectPath:95` `neighborFixesPath:109` `NEIGHBOR_SEEN_MAX_IDS:121` `pruneNeighborSeen:138` `readJsonlDetail:202` `readJsonl:237` `appendJsonlDetail:246` `appendJsonl:257` |
| `lib/macro/supersede.js` | 18.1 | `SUPERSEDE_ROWS:15` `SUPERSEDE_MAX:16` `SUPERSEDE_SIM:17` `SUPERSEDE_REPEAT:18` `tokensOf:40` `conflictOf:186` `supersedeMode:230` `conflictCandidatesOf:238` `supersedeSuggestNote:279` `supersedeApplyLead:290` `DUP_HEAD:307` `DUP_TITLE:310` `duplicateCandidatesOf:320` `supersedeAdvice:358` |
| `lib/macro/tokencost.js` | 4.5 | `COST_SHOW_MIN:22` `COST_HINT_MIN:25` `BUDGET_MIN:28` `estTokens:31` `fmtTokens:39` `budgetOf:54` `costSentence:75` `readCostTail:84` |
| `lib/macro/tools.js` | 4.8 | `createUnifiedTools:71` `createAliasTools:91` |
| `lib/macro/topicpages.js` | 12.5 | `TOPIC_MIN_SHARED_KEYWORDS:29` `TOPIC_MIN_MEMBERS:30` `TOPIC_MIN_GRAPH_LINKS:31` `TOPIC_PAGE_MEMBER_MAX:40` `TOPIC_TITLE_MAX:42` `TOPIC_SUMMARY_MAX:44` `topicPagesMode:47` `keywordsOf:62` `topicRowsOf:93` `sharedKeywords:116` `buildTopicPages:139` `pageBytesOf:243` `coveredBytesOf:253` `inflateRatioOf:266` `topicNavOf:276` |
| `lib/macro/tree.js` | 6.7 | `treeOf:48` `treeNote:127` |
| `lib/macro/visibility.js` | 4.5 | `ownerStoreFor:57` `recordOwnerFor:74` `touchOwnerFor:93` `visibilityFor:109` `withVisibility:131` |
| `lib/macro/vocab.js` | 10.8 | `VOCAB_LEVELS:19` `VOCAB_INDEX_LIMIT:22` `MIN_SUGGEST_SCORE:29` `keywordsOf:42` `cleanTerm:60` `termScore:129` `vocabIndex:163` `suggestTerms:241` `termMissText:267` |
| `lib/macro/why.js` | 11.0 | `buildWhy:152` |
| `lib/mcp/server.js` | 7.5 | `serveStdio:43` |
| `lib/mcp/stdio.js` | 5.5 | `versionOf:27` `workspaceOf:37` `startMcp:62` `main:119` |
| `lib/rerank/download.js` | 3.3 | `FILES:19` `CJK_REPO:28` `CJK_FILES:29` `downloadModel:57` |
| `lib/rerank/provider.js` | 29.5 | `defaultModelDir:29` `sharedModelRoot:46` `modelCandidates:58` `resolveModelDir:70` `defaultCjkModelDir:81` `cjkModelCandidates:90` `resolveCjkModelDir:100` `textModeOf:113` `pairText:121` `skipReasonOf:162` `pickRerankLang:180` `createRerank:186` `RERANK_DEPTH_FACTOR:554` `capRerankHits:555` |
| `lib/rerank/runtime.js` | 9.8 | `MODEL_FILES:18` `SP_MODEL_FILES:27` `tokenizerKindOf:34` `modelFilePathOf:45` `modelFilesOf:58` `modelReady:61` `openRuntime:117` |
| `lib/rerank/tokenizer.js` | 6.9 | `WordPieceTokenizer:109` |
| `lib/ui/page.js` | 17.7 | `PAGE_HTML:11` |
| `lib/ui/server.js` | 8.7 | `startUi:79` |

## 4. 工具面（memory_* 注册点）

| 工具 | 位置 |
| --- | --- |
| `memory_admin` | `lib/macro/defs/admin.js:566` |
| `memory_audit` | `lib/macro/defs/audit.js:721` |
| `memory_dream` | `lib/macro/defs/dream.js:48` |
| `memory_link` | `lib/macro/defs/link.js:216` |
| `memory_project` | `lib/macro/defs/project.js:297` |
| `memory_read` | `lib/macro/defs/read.js:42` |
| `memory_remember` | `lib/macro/defs/remember.js:391` |
| `memory_search` | `lib/macro/defs/search.js:1263` |
| `memory_update` | `lib/macro/defs/update.js:83` |

## 5. HTTP 路由面

| 提供方 | 方法 | 路由 | 注册点 |
| --- | --- | --- | --- |
| nebula | POST | `/unlock` | `vendor/dsh-memory-nebula/lib/host/http.js:701` |
| nebula | GET | `/diagnostics` | `vendor/dsh-memory-nebula/lib/host/http.js:806` |
| nebula | GET | `/progress` | `vendor/dsh-memory-nebula/lib/host/http.js:839` |
| nebula | GET | `/ping` | `vendor/dsh-memory-nebula/lib/host/http.js:853` |
| nebula | GET | `/graph` | `vendor/dsh-memory-nebula/lib/host/http.js:873` |
| nebula | GET | `/node` | `vendor/dsh-memory-nebula/lib/host/http.js:916` |
| nebula | GET | `/recall` | `vendor/dsh-memory-nebula/lib/host/http.js:930` |
| nebula | GET | `/path` | `vendor/dsh-memory-nebula/lib/host/http.js:949` |
| nebula | GET | `/overview` | `vendor/dsh-memory-nebula/lib/host/http.js:963` |
| nebula | GET | `/project` | `vendor/dsh-memory-nebula/lib/host/http.js:971` |
| nebula | GET | `/hygiene` | `vendor/dsh-memory-nebula/lib/host/http.js:979` |
| nebula | GET | `/mutes` | `vendor/dsh-memory-nebula/lib/host/http.js:986` |
| nebula | GET | `/star/regions` | `vendor/dsh-memory-nebula/lib/host/http.js:992` |
| nebula | GET | `/events` | `vendor/dsh-memory-nebula/lib/host/http.js:998` |
| nebula | POST | `/link` | `vendor/dsh-memory-nebula/lib/host/http.js:1019` |
| nebula | POST | `/unlink` | `vendor/dsh-memory-nebula/lib/host/http.js:1028` |
| nebula | POST | `/mute` | `vendor/dsh-memory-nebula/lib/host/http.js:1036` |
| nebula | POST | `/unmute` | `vendor/dsh-memory-nebula/lib/host/http.js:1045` |
| nebula | GET | `/bridge` | `vendor/dsh-memory-nebula/lib/host/http.js:1056` |
| nebula | GET | `/sources` | `vendor/dsh-memory-nebula/lib/host/http.js:1088` |
| nebula | POST | `/ingest` | `vendor/dsh-memory-nebula/lib/host/http.js:1092` |
| nebula | GET | `/ledger` | `vendor/dsh-memory-nebula/lib/host/http.js:1113` |
| nebula | GET | `/export` | `vendor/dsh-memory-nebula/lib/host/http.js:1120` |
| nebula | GET | `/share` | `vendor/dsh-memory-nebula/lib/host/http.js:1132` |
| nebula | POST | `/refresh` | `vendor/dsh-memory-nebula/lib/host/http.js:1162` |
| nebula | GET | `/blueprint/templates` | `vendor/dsh-memory-nebula/lib/host/http.js:1199` |
| nebula | POST | `/blueprint/from-template` | `vendor/dsh-memory-nebula/lib/host/http.js:1203` |
| nebula | GET | `/blueprint/trash` | `vendor/dsh-memory-nebula/lib/host/http.js:1210` |
| nebula | POST | `/blueprint/node` | `vendor/dsh-memory-nebula/lib/host/http.js:1238` |
| nebula | POST | `/blueprint/restore` | `vendor/dsh-memory-nebula/lib/host/http.js:1250` |
| nebula | GET | `/blueprint/preview` | `vendor/dsh-memory-nebula/lib/host/http.js:1258` |
| nebula | GET | `/blueprint/export` | `vendor/dsh-memory-nebula/lib/host/http.js:1264` |
| nebula | POST | `/blueprint/import` | `vendor/dsh-memory-nebula/lib/host/http.js:1270` |
| nebula | POST | `/blueprint/duplicate` | `vendor/dsh-memory-nebula/lib/host/http.js:1277` |
| nebula | POST | `/blueprint/reorder` | `vendor/dsh-memory-nebula/lib/host/http.js:1285` |
| nebula | GET | `/blueprint/candidates` | `vendor/dsh-memory-nebula/lib/host/http.js:1294` |
| nebula | POST | `/blueprint/adopt` | `vendor/dsh-memory-nebula/lib/host/http.js:1308` |
| nebula | GET | `/blueprint/publishes` | `vendor/dsh-memory-nebula/lib/host/http.js:1316` |
| nebula | POST | `/blueprint/rollback` | `vendor/dsh-memory-nebula/lib/host/http.js:1324` |
| nebula | POST | `/blueprint/publish` | `vendor/dsh-memory-nebula/lib/host/http.js:1336` |

## 6. 数据模型（CREATE TABLE 事实）

| 文件 | 角色 | 表（名称:行号） |
| --- | --- | --- |
| `vendor/meow-memory/lib/index.js` | meow 七层记忆库与工具实现 | soul:520 · user:521 · project:522 · fact:525 · lesson:527 · topic:530 · rules:533 · dream_log:642 · windows:651 · dream_meta:662 · dream_skip:666 · <REVISION_TABLE>:11001 · <VALIDITY_TABLE>:11071 |
| `vendor/dsh-memory-nebula/lib/host/store.js` | nebula 只读索引 sidecar | links:37 · meta:45 · cache:49 · events:54 · mutes:61 · blueprints:68 · blueprint_nodes:78 · blueprint_publishes:97 · star_regions:108 |

## 7. 前端与产物

| 文件 | KB | 说明 |
| --- | --- | --- |
| `lib/client.js` | 260.3 | 由 `build.mjs` 拼接生成，禁止手改 |
| `vendor/dsh-memory-nebula/lib/web/app.js` | 219.2 | 星图单页应用（同源 iframe） |
| `vendor/dsh-memory-nebula/lib/web/api.js` | 17.7 | 前端 API 封装（写操作受 snapshotNo 拦截） |

## 8. 验证面

- 探针：`tools/probe-*.mjs` 共 151 支；全量入口 `node tools/check-all.mjs`，判据源 `tools/criteria.mjs`。
- 构建：`node build.mjs` 生成 `lib/client.js`；`node tools/build-dual.mjs`、`node tools/build-sea.mjs` 负责发行包。
- 同步：`node tools/sync-trees.mjs`（工作树 ↔ 实装目录，`--apply` 才写）。

## 9. 文档面

| 文档 | KB |
| --- | --- |
| `docs/ARCHITECTURE.md` | 25.9 |
| `docs/BENCH-ZH.md` | 19.8 |
| `docs/BLUEPRINT.md` | 14.3 |
| `docs/CHANGELOG.md` | 789.6 |
| `docs/CLAIMS-MATRIX.md` | 8.1 |
| `docs/CONTRIBUTING.md` | 7.1 |
| `docs/DECISIONS.md` | 15.8 |
| `docs/DEVELOPMENT.md` | 14.0 |
| `docs/EVAL-CLAIMS.md` | 197.7 |
| `docs/GLOSSARY.md` | 14.6 |
| `docs/INTERNAL.md` | 2080.3 |
| `docs/INTRO.md` | 9.5 |
| `docs/MAC.md` | 12.2 |
| `docs/NEBULA-UI-CONSTRAINTS.md` | 10.9 |
| `docs/ONBOARDING.md` | 7.5 |
| `docs/OPERATIONS.md` | 12.6 |
| `docs/PLAN-0.4.md` | 60.5 |
| `docs/PLAN-0.6.md` | 194.1 |
| `docs/PLAN-AUDIT.md` | 80.4 |
| `docs/PLAN-BLUEPRINT-UI.md` | 133.1 |
| `docs/PLAN-COMMERCIAL.md` | 67.9 |
| `docs/PLAN-GAIN.md` | 41.1 |
| `docs/PLAN-HISTORY.md` | 5.6 |
| `docs/PLAN-LOCOMO.md` | 22.4 |
| `docs/PLAN-MAC.md` | 9.6 |
| `docs/PLAN-MULTI-AGENT.md` | 90.9 |
| `docs/PLAN-NEBULA-UI.md` | 26.9 |
| `docs/PLAN-NEBULA.md` | 29.8 |
| `docs/PLAN-RECALL.md` | 27.9 |
| `docs/PLAN-SCORE.md` | 66.4 |
| `docs/PLAN-SECURITY.md` | 41.7 |
| `docs/PLAN-SETTINGS.md` | 31.5 |
| `docs/PLAN-UNIVERSAL.md` | 33.4 |
| `docs/PLAN-W5.md` | 31.2 |
| `docs/READINGS.md` | 29.6 |
| `docs/README.md` | 6.6 |
| `docs/RECALL-SCHEMA.md` | 10.7 |
| `docs/REJECTED.md` | 11.1 |
| `docs/RELEASE.md` | 15.7 |
| `docs/SECURITY.md` | 9.6 |
| `docs/TESTING.md` | 10.9 |
