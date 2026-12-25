// Strenger kleiner XML-Leser nur für Tests: Er wirft bei allem, was nicht wohlgeformt ist. Der Test läuft ohne Browser.
export interface Node {
  name: string
  attributes: Record<string, string>
  children: Node[]
  text: string
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" }
const plain = (text: string): string => text.replace(/&([^;\s]*);?/g, (all, name: string) => {
  if (!all.endsWith(";") || !(name in ENTITIES)) throw new Error(`Entität ${all}`)
  return ENTITIES[name]
})
// eslint-disable-next-line no-control-regex
const FORBIDDEN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/

export function readXml(source: string): Node {
  if (FORBIDDEN.test(source)) throw new Error("verbotenes Zeichen")
  const head = /^<\?xml version="1\.0" encoding="UTF-8"\?>\n/.exec(source)
  if (!head) throw new Error("Kopf fehlt")
  const root: Node = { name: "", attributes: {}, children: [], text: "" }, open = [root]
  const token = /<(\/?)([a-z][a-z-]*)((?: [a-z-]+="[^"<]*")*)(\/?)>|([^<]+)/gy
  token.lastIndex = head[0].length
  while (token.lastIndex < source.length) {
    const from = token.lastIndex, m = token.exec(source)
    if (!m) throw new Error(`Stelle ${from}: ${source.slice(from, from + 40)}`)
    const [, closing, name, attributes, empty, text] = m, top = open[open.length - 1]
    if (text !== undefined) {
      if (top === root || text.includes("]]>")) throw new Error("Text an falscher Stelle")
      top.text += plain(text)
    } else if (closing) {
      if (top.name !== name || attributes || empty) throw new Error(`</${name}> schließt <${top.name}>`)
      open.pop()
    } else {
      const node: Node = { name, attributes: Object.fromEntries([...attributes.matchAll(/ ([a-z-]+)="([^"]*)"/g)].map((a) => [a[1], plain(a[2])])), children: [], text: "" }
      top.children.push(node)
      if (!empty) open.push(node)
    }
  }
  if (open.length !== 1 || root.children.length !== 1) throw new Error("nicht geschlossen")
  return root.children[0]
}

export const all = (node: Node, name: string): Node[] => node.children.flatMap((c) => [...(c.name === name ? [c] : []), ...all(c, name)])
export const child = (node: Node, name: string): Node | undefined => node.children.find((c) => c.name === name)
export const textOf = (node: Node, name: string): string => child(node, name)?.text ?? ""
