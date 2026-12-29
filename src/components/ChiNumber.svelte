<script lang="ts">
  /* chi-system v2.2.0 動效：數字逐位滾動（ChiNumber，vendored motion.js）。
   * 沒載到 motion.js 時退回純數字，計數口徑與文字語意不變。 */
  export let value: number;
  export let label = '';

  type ChiNumberApi = {
    set: (element: Element, value: number, options?: { label?: string }) => void;
  };

  function render(node: HTMLElement, current: number) {
    const api = (window as unknown as { ChiNumber?: ChiNumberApi }).ChiNumber;
    if (api) api.set(node, current, { label: label || String(current) });
    else node.textContent = String(current);
  }

  function chiNumber(node: HTMLElement, current: number) {
    render(node, current);
    return {
      update(next: number) {
        render(node, next);
      },
    };
  }
</script>

<span use:chiNumber={value}>{value}</span>
