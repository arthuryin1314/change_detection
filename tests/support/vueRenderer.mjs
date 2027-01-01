import { createRenderer } from 'vue'

export const renderer = createRenderer({
  createElement: tag => {
    let scrollCount = 0
    let focusCount = 0
    return {
      tag, children: [], style: {}, clientHeight: 0,
      get scrollsIntoView() { return scrollCount },
      scrollIntoView() { scrollCount++ },
      get focuses() { return focusCount },
      focus() { focusCount++ },
    }
  },
  createText: text => ({ text }), createComment: text => ({ text }),
  setText: (node, text) => { node.text = text }, setElementText: (node, text) => { node.text = text },
  parentNode: node => node.parent,
  nextSibling: node => node.parent.children[node.parent.children.indexOf(node) + 1] || null,
  patchProp: (node, key, previous, value) => { node[key] = value },
  insert(node, parent, anchor = null) {
    if (node.parent) node.parent.children.splice(node.parent.children.indexOf(node), 1)
    node.parent = parent
    const index = anchor === null ? parent.children.length : parent.children.indexOf(anchor)
    parent.children.splice(index, 0, node)
  },
  remove(node) { node.parent.children.splice(node.parent.children.indexOf(node), 1) },
})
