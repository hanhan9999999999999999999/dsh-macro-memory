// 尝试用插件构建产物渲染真实的 dream 消息（只读：库文件是副本）
const MOD = 'D:\\dsh-home\\profiles\\desktop\\node_modules\\meow-memory\\lib\\index.js'
const mod = await import('file:///' + MOD.replace(/\\/g, '/'))
const keys = Object.keys(mod).filter((k) => /Db|dream|Dream/.test(k))
console.log('exports matching:', keys.join(', '))
