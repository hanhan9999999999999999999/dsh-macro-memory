// 行为冒烟：直接调用重建产物的纯函数，确认「重建 = 可运行 = 行为可断言」
const mod = await import('./out/index.js')
const {
  tokenize, stemEn, newId, relativeTime, projectList, projectCovers, isGlobalProject,
  mergeConfigLayer, CONFIG_DEFAULTS, LEVELS, PROJECT_SUBCATEGORIES,
} = mod

const show = (label, v) => console.log(label.padEnd(34), JSON.stringify(v))

console.log('=== 分词 ===')
show('tokenize(记忆插件很强大)', tokenize('记忆插件很强大'))
show('tokenize(单个汉字「记」)', tokenize('记'))
show('tokenize(Hello, Caches!)', tokenize('Hello, Caches!'))
show('stemEn(caches)', stemEn('caches'))
show('stemEn(v2)', stemEn('v2'))

console.log('=== 标识与时间 ===')
show('newId()', newId())
show('newId() 长度', newId().length)
show('relativeTime(now)', relativeTime(Date.now()))
show('relativeTime(now-3h)', relativeTime(Date.now() - 3 * 3600_000))

console.log('=== 项目名解析（已知坑：多值串） ===')
show('projectList(dsh-live2d,全局)', projectList('dsh-live2d,全局'))
show('projectCovers(全局, x)', projectCovers('全局', 'x'))
show('isGlobalProject(全局)', isGlobalProject('全局'))

console.log('=== 配置合并 ===')
show('mergeConfigLayer 整键覆盖', mergeConfigLayer({ enabled: true }, { enabled: false }))
show('mergeConfigLayer dream 浅合并', mergeConfigLayer(
  { dream: { enabled: true, idleMinutes: 180, timeZone: 'Asia/Shanghai' } },
  { dream: { idleMinutes: 60 } },
))
show('CONFIG_DEFAULTS keys', Object.keys(CONFIG_DEFAULTS))
show('LEVELS', LEVELS)
show('PROJECT_SUBCATEGORIES', PROJECT_SUBCATEGORIES)
