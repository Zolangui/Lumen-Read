import EpubCFI from './epubcfi'

// Only the immutable source scan may reuse sibling positions. A rendered
// document can change during annotation, so ordinary EpubCFI stays uncached.
export class SourceCfi extends EpubCFI {
  private readonly positions = new WeakMap<Node, number>()

  override position(node: Node): number {
    const known = this.positions.get(node)
    if (known !== undefined) return known
    let elements = 0
    let texts = 0
    for (
      let child = node.parentNode!.firstChild;
      child;
      child = child.nextSibling
    ) {
      if (child.nodeType === 1) this.positions.set(child, elements++)
      if (child.nodeType === 3) this.positions.set(child, texts++)
    }
    return this.positions.get(node) ?? super.position(node)
  }

  anchor(node: Node, offset: number | null): string {
    this.path = this.pathTo(node, offset)
    return this.toString()
  }
}
