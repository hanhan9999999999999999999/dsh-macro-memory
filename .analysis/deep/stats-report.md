# 真实库统计（DSH Live2D 工作区，只读副本）

## 行数
| 表 | 行数 |
|---|---|
| soul | 0 |
| user | 10 |
| project | 173 |
| fact | 37 |
| lesson | 320 |
| topic | 28 |
| rules | 16 |
| windows | 9 |
| dream_log | 10 |
| dream_meta | 2 |
| dream_skip | 0 |

## status 分布
- user : active=9, archived=1
- project : active=28, archived=142, stale=3
- fact : active=32, archived=5
- lesson : active=308, archived=12
- topic : active=21, archived=2, stale=5
- rules : active=12, archived=4

## importance 分布
- project : 2→82, 3→90, 4→1
- fact : 1→1, 2→21, 3→14, 4→1
- lesson : 1→2, 2→89, 3→172, 4→57
- topic : 1→1, 2→21, 3→6
- rules : 3→10, 4→6

## project 分布（project 表）
- dsh-live2d 171
- dafeiyu 1
- aaaagent 1

## lesson 的 project 分布
- dsh-live2d 264
- 全局 38
- dsh-live2d,全局 7
- 大肥鱼 4
- dsh-live2d,aaaagent 2
- dsh,dsh-live2d 2
- dafeiyu,全局 1
- dafeiyu 1
- aaaagent 1

## 正文长度
| 表 | min | avg | max | 合计 |
|---|---|---|---|---|
| user | 65 | 145 | 295 | 1445 |
| fact | 75 | 296 | 660 | 10960 |
| lesson | 44 | 214 | 600 | 68427 |
| topic | 144 | 430 | 955 | 12045 |
| project | 53 | 389 | 1731 | 67318 |
| rules | 64 | 146 | 418 | 2330 |

## keywords 缺失情况
- fact : 空/缺失 0 / 37
- lesson : 空/缺失 0 / 320
- topic : 空/缺失 0 / 28
- project : 空/缺失 0 / 173
- user : 空/缺失 0 / 10
- rules : 空/缺失 0 / 16

## lesson 时间跨度
{"mn":1793500915966,"mx":1794953459953,"umin":1794112234469,"umax":1794953459953}

## dream_log（全量）
- 2026-11-07T22:01:36.601Z | window dream done: 1ff2a4e6 groups=3 stamped=305 T=2026-11-07T11:45:25.840Z | changes 2 B | note 
- 2026-11-08T11:16:09.150Z | window dream done: 1ff2a4e6 groups=3 stamped=320 T=2026-11-08T04:30:34.469Z | changes 2 B | note 
- 2026-11-08T14:56:40.873Z | window dream done: 480146af groups=3 stamped=15 T=2026-11-08T11:33:39.197Z | changes 2 B | note 
- 2026-11-08T21:49:29.297Z | window dream done: f51d9145 groups=3 stamped=13 T=2026-11-08T18:24:12.815Z | changes 2 B | note 
- 2026-11-09T16:22:38.942Z | window dream done: f51d9145 groups=3 stamped=16 T=2026-11-09T13:03:11.609Z | changes 2 B | note 
- 2026-11-10T13:34:53.119Z | window dream done: fc4acf48 groups=3 stamped=77 T=2026-11-10T03:44:07.535Z | changes 2 B | note 
- 2026-11-11T04:21:55.894Z | window dream done: 4423769e groups=3 stamped=35 T=2026-11-11T00:24:30.845Z | changes 2 B | note 
- 2026-11-11T22:08:51.194Z | window dream done: e09dc299 groups=3 stamped=10 T=2026-11-11T18:48:43.403Z | changes 2 B | note 
- 2026-11-12T16:55:07.509Z | window dream done: e09dc299 groups=3 stamped=24 T=2026-11-12T12:26:39.043Z | changes 2 B | note 
- 2026-11-16T12:42:06.873Z | window dream done: cbf7f567 groups=1 stamped=2 T=2026-11-16T09:27:39.194Z | changes 24 B | note 

## windows（字段摘要）
- session- | D:\document\DSH Live2D | event 1794112234469 | dream 1794136569148 | owner - | idx -
- session- | D:\document\DSH Live2D | event 1794137619197 | dream 1794149800872 | owner - | idx -
- session- | D:\document\DSH Live2D | event 1794229391609 | dream 1794241358940 | owner - | idx -
- session- | D:\document\DSH Live2D | event 1794282247535 | dream 1794317693117 | owner - | idx -
- session- | D:\document\DSH Live2D | event 1794356670845 | dream 1794370915893 | owner - | idx -
- session- | D:\document\DSH Live2D | event 1794516839056 | dream 1794502507508 | owner - | idx -
- session- | D:\document\DSH Live2D | event 1794832589726 | dream 1794832926872 | owner - | idx -
- session- | D:\document\DSH Live2D | event 1794833177896 | dream - | owner - | idx -
- session- | D:\document\DSH Live2D | event 1795007558491 | dream - | owner 11380:d4u14n8u | idx 0

## dream_meta
- last_check = 1795007440398 (integer)
- dreamplan:session-2dc4c379-7399-4da2-9717-ac800942b8e2 = [{"kind":"atomic","groups":[{"name":"aaaagent","rows":[{"id" (text)

## 表体积
- lesson 248.0 KB
- project 212.0 KB
- dream_meta 76.0 KB
- topic 40.0 KB
- fact 32.0 KB
- sqlite_autoindex_lesson_1 20.0 KB
- rules 16.0 KB
- user 12.0 KB
- sqlite_schema 12.0 KB
- sqlite_autoindex_project_1 12.0 KB
- windows 4.0 KB
- sqlite_sequence 4.0 KB
- sqlite_autoindex_windows_1 4.0 KB
- sqlite_autoindex_user_1 4.0 KB
- sqlite_autoindex_topic_1 4.0 KB
- sqlite_autoindex_soul_1 4.0 KB
- sqlite_autoindex_rules_1 4.0 KB
- sqlite_autoindex_fact_1 4.0 KB
- sqlite_autoindex_dream_skip_1 4.0 KB
- sqlite_autoindex_dream_meta_1 4.0 KB
- soul 4.0 KB
- dream_skip 4.0 KB
- dream_log 4.0 KB