## 4.7 复现与校验

本章所有数字与结论都可用下面四段脚本复现（只读，不改任何文件）。

### 4.7.1 体量统计（§4.0 表、§4.4.1 表）

```powershell
$root='D:\dsh-home\profiles\desktop\node_modules\meow-memory\lib\prompts'
$slots='system-guide','reflect','dream-header','dream-atomic','dream-topic',
        'dream-project-summary','welcome-guide','first-create-notice',
        'external-memory-notice','labels','tools'
foreach($lang in 'zh','en','pt-br'){
  foreach($s in $slots){
    $p=Join-Path $root "$lang\$s.md"
    $t=[IO.File]::ReadAllText($p).TrimEnd()   # 与 loader 的 /\s+$/ 剥离对齐
    '{0,-6}{1,-24}{2,7}{3,7}{4,5}' -f $lang,$s,(Get-Item $p).Length,$t.Length,($t -split "`n").Count
  }
}
```

### 4.7.2 占位符集合（§4.3）

```powershell
Get-ChildItem "$root\zh\*.md" | ForEach-Object {
  $s=(Get-Content -Raw $_.FullName)
  $ph=[regex]::Matches($s,'\{([A-Za-z][A-Za-z0-9_.-]*)\}') | ForEach-Object { $_.Groups[1].Value } | Sort-Object -Unique
  '{0}: {1}' -f $_.Name, ($ph -join ', ')
}
```

注意：正则要跳过 `{\"level\":...}` 这类 JSON 示例（所以要求首字符是字母），也要跳过`a. N.` 这类编号（不含花括号，天然不匹配）。

### 4.7.3 三语键集与哈希（§4.4.9）

```powershell
# 键集 diff（labels / tools）
$keys = { param($p) (Get-Content $p | Where-Object { $_ -like '- *: *' } |
          ForEach-Object { ($_ -split ': ')[0].Substring(2) }) }
foreach($s in 'labels','tools'){
  $z=@(& $keys "$root\zh\$s.md"); $e=@(& $keys "$root\en\$s.md")
  "zh=$($z.Count) en=$($e.Count)  仅zh=$(($z|?{$_ -notin $e}) -join ',')  仅en=$(($e|?{$_ -notin $z}) -join ',')"
}
# 三语同哈希
Get-ChildItem $root -Directory | ForEach-Object { $l=$_.Name
  Get-ChildItem "$($_.FullName)\*.md" | ForEach-Object {
    '{0}|{1}|{2}' -f $_, $l, (Get-FileHash $_.FullName -Algorithm SHA256).Hash } } |
  Group-Object { ($_ -split '\|')[2] } | Where-Object Count -gt 1
```

### 4.7.4 关键代码位置索引

| 主题 | 位置 |
|------|------|
| 槽位清单 / 校验表 | `prompt-loader.ts:57-69` / `:74-80` |
| 三级查找与后处理 | `prompt-loader.ts:86-99` |
| 占位符填充 | `prompt-loader.ts:102-106` |
| 键值解析 | `prompt-loader.ts:109-127` |
| 缺占位符 / 缺键 throw | `prompt-loader.ts:134` / `:142` |
| 语言状态 | `prompt-loader.ts:39-54`；`index.ts:1195`、`:849` |
| 覆盖层目录 | `prompt-loader.ts:34-36`（`activeHomeDir()/prompts`） |
| `system-guide` 注入 | `index.ts:130` |
| `reflect` 任务书 | `reflect.ts:126`、`:133` |
| dream 任务书（四槽位） | `dream.ts:187`（组标记）、`:191`、`:201`、`:213` |
| 三个 notice | `index.ts:1490`、`:1572`、`:1597`（触发条件 `:1486`、`:1569`、`:1591`） |
| 工具文案调用 | `tools.ts:19`（`T`）、`:21`（`L`）、`dream.ts:511` |
| labels 框架词 | `inject.ts:256`、`:333`、`:335`、`:419`、`:599`；`db.ts:44`；`tools.ts:850` |
| 检索实现（对账 D0） | `tools.ts:449`、`:482-491`、`:495` |
| 去重实现（对账 D1） | `tools.ts:179-189`、`:285` |
| 分词（对账 D6） | `bm25.ts:56-82`、`:113` |
| 全局标记缓存（对账 D7） | `db.ts:57-109` |

### 4.7.5 本章结论（五条）

1. **文案层是数据，不是文档。** 11 个 .md、17668 个字符、三语完全同构的键集；改一个字符
   就改模型行为，加载器没有校验和、没有版本戳、没有 schema——只有「必需占位符」与
   「缺键 throw」两道运行期断言。
2. **loader 的设计取向是「宁可暴露、绝不静默」。** 函数式 `replaceAll`、缺键 throw、
   必需占位符断言，都是为了不让错误文案悄悄进 prompt。唯一的静默点正好在结构性缺口上：
   `SLOT_PARAMS` 漏登记的两个槽位（D4）。
3. **行为文案的可信度很高。** 检索构成（前 5 + 后 5）、k 范围、时间重排、dream 调度窗口、
   首轮注入口径，五条全部与代码逐条对得上（D0）。这说明这些文案是跟着实现改过的。
4. **失败集中在「承诺了没有的行为」与「三语规格分叉」。** keywords 自动提取（D2）、
   相似度口径（D1）、8-13 无校验（D3）属于前者；dream 总结规格（D9）、分词语言论（D6）、
   pt-br 的 `femwa`（D14）属于后者。前者模型会照着做然后撞墙，后者用户换语言就换规格。
5. **最值得改的一句话是 `welcome-guide` 的分词表述。** 它决定用户「要不要把记忆写成某种
   语言」，而 zh 与 en 给出的答案互斥；真实机制（查询与条目必须落在同一 token 空间）比
   两边都更简单、也更好解释。

### 4.7.6 只读声明

本章全部工作为只读：模板文件、源码副本、README 均未被修改（`lib/prompts/**` 与`meow-memory-src/**` 的 mtime 在本次会话中未变化）。所有中间产物（审计脚本、拼装脚本、分段 .md）都在 `.analysis\tmp\` 下，可随时删除；成品就是本文件`.analysis\deep\04-prompts.md`。

> 版本线索：`prompt-loader.ts` 头部注释写「v0.19.0：prompt 文案外置为数据文件」；
> `bm25.ts` 的切词注释写「v0.20.0 语言无关」。也就是说「文案全部外置」与「分词去语言化」
> 是相邻两个版本的事——`welcome-guide` 与 en 包的三处分歧（D6）大概率就产生在这个过渡期：
> zh 的 welcome-guide 是按 v0.20.0 的新机制改的，en/pt-br 还留着 v0.19.0 的说法。
