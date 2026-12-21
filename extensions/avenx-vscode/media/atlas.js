// @ts-check
// The Atlas graph in a webview: a layered drawing of the model the extension
// posts, with kind filters, search, pan and zoom, and a details pane. Node
// kinds are laid out in columns from the entry points (routes) to the data
// (state, events), so edges, which point in the dependency direction, mostly
// run left to right.
(function () {
  const vscode = acquireVsCodeApi();
  const SVG = 'http://www.w3.org/2000/svg';

  const KINDS = [
    'route',
    'guard',
    'page',
    'component',
    'bridge',
    'handler',
    'binding',
    'action',
    'computed',
    'getter',
    'resource',
    'provide',
    'inject',
    'state',
    'event',
  ];
  /** The structure, as `avenx atlas --graph` draws it by default. */
  const DEFAULT_KINDS = ['route', 'guard', 'page', 'component', 'bridge'];
  const KIND_LABELS = {
    route: 'Routes',
    guard: 'Guards',
    page: 'Pages',
    component: 'Components',
    bridge: 'Bridges',
    handler: 'Handlers',
    binding: 'Bindings',
    action: 'Actions',
    computed: 'Computed',
    getter: 'Getters',
    resource: 'Resources',
    provide: 'Provides',
    inject: 'Injects',
    state: 'State',
    event: 'Events',
  };
  const NODE_HEIGHT = 26;
  const ROW_GAP = 10;
  const COLUMN_GAP = 90;
  const FOCUS_DEPTH = 2;

  const saved = vscode.getState() ?? {};
  const view = {
    /** @type {any} */
    model: null,
    /** @type {Set<string>} */
    kinds: new Set(saved.kinds ?? DEFAULT_KINDS),
    /** @type {string | null} */
    selected: null,
    focus: false,
    query: '',
    transform: { x: 20, y: 20, k: 1 },
    /** @type {Map<string, {x: number, y: number, w: number, node: any}>} */
    layout: new Map(),
    fitPending: true,
  };

  const $ = (id) => /** @type {HTMLElement} */ (document.getElementById(id));
  const svg = /** @type {SVGSVGElement} */ (/** @type {unknown} */ ($('graph')));
  const viewport = /** @type {SVGGElement} */ (/** @type {unknown} */ ($('viewport')));
  const stage = $('stage');
  const status = $('status');
  const details = $('details');
  const projectSelect = /** @type {HTMLSelectElement} */ ($('project'));
  const search = /** @type {HTMLInputElement} */ ($('search'));

  if (document.body.dataset.host === 'panel') {
    $('expand').hidden = true;
  }

  // ---- Model helpers ----------------------------------------------------

  /** @param {string | undefined} id */
  function shortOwner(id) {
    return id ? id.slice(id.indexOf(':') + 1) : '';
  }

  /** @param {any} node */
  function labelOf(node) {
    switch (node.kind) {
      case 'binding':
        return `{{ ${node.expression ?? node.binding ?? ''} }}`;
      case 'handler':
        return `@${node.event ?? 'event'} ${node.expression ?? ''}`.trim();
      case 'state':
      case 'computed':
      case 'getter':
      case 'action':
      case 'event':
      case 'resource':
      case 'provide':
      case 'inject':
        return node.owner ? `${shortOwner(node.owner)}.${node.name}` : node.name;
      default:
        return node.name ?? node.id;
    }
  }

  /** @param {any} node */
  function locOf(node) {
    if (node.loc?.file) {
      return node.loc;
    }
    return node.file ? { file: node.file } : null;
  }

  function nodesById() {
    return new Map((view.model?.nodes ?? []).map((node) => [node.id, node]));
  }

  /**
   * The node ids within `depth` steps of `id`, either direction.
   * @param {string} id
   * @param {number} depth
   */
  function neighbourhood(id, depth) {
    const edges = view.model.edges;
    const seen = new Set([id]);
    let frontier = [id];
    for (let step = 0; step < depth; step++) {
      const next = [];
      for (const edge of edges) {
        for (const [from, to] of [
          [edge.from, edge.to],
          [edge.to, edge.from],
        ]) {
          if (frontier.includes(from) && !seen.has(to)) {
            seen.add(to);
            next.push(to);
          }
        }
      }
      frontier = next;
    }
    return seen;
  }

  /** The nodes and edges to draw. */
  function visibleGraph() {
    const all = view.model?.nodes ?? [];
    let nodes;
    if (view.focus && view.selected) {
      const near = neighbourhood(view.selected, FOCUS_DEPTH);
      nodes = all.filter((node) => near.has(node.id));
    } else {
      nodes = all.filter((node) => view.kinds.has(node.kind) || node.id === view.selected);
    }
    const ids = new Set(nodes.map((node) => node.id));
    const edges = (view.model?.edges ?? []).filter((edge) => ids.has(edge.from) && ids.has(edge.to));
    return { nodes, edges };
  }

  // ---- Layout -----------------------------------------------------------

  /** @param {string} text */
  function textWidth(text) {
    return Math.min(260, Math.max(48, text.length * 7 + 22));
  }

  /**
   * Columns by kind, rows ordered by the barycenter of each node's
   * neighbours, a few sweeps each way, to keep edges short and few crossing.
   * @param {any[]} nodes
   * @param {any[]} edges
   */
  function layout(nodes, edges) {
    const columns = KINDS.map((kind) => nodes.filter((node) => node.kind === kind)).filter((column) => column.length);
    for (const column of columns) {
      column.sort((a, b) => (a.owner ?? '').localeCompare(b.owner ?? '') || labelOf(a).localeCompare(labelOf(b)));
    }

    const neighbours = new Map(nodes.map((node) => [node.id, []]));
    for (const edge of edges) {
      neighbours.get(edge.from)?.push(edge.to);
      neighbours.get(edge.to)?.push(edge.from);
    }
    const row = new Map();
    const index = () => columns.forEach((column) => column.forEach((node, i) => row.set(node.id, i)));
    index();
    for (let sweep = 0; sweep < 6; sweep++) {
      const order = sweep % 2 === 0 ? columns : [...columns].reverse();
      for (const column of order) {
        const weight = new Map(
          column.map((node, i) => {
            const near = neighbours.get(node.id).filter((id) => row.has(id));
            const center = near.length ? near.reduce((sum, id) => sum + row.get(id), 0) / near.length : i;
            return [node.id, center];
          }),
        );
        column.sort((a, b) => weight.get(a.id) - weight.get(b.id));
        column.forEach((node, i) => row.set(node.id, i));
      }
    }

    const tallest = Math.max(0, ...columns.map((column) => column.length));
    const placed = new Map();
    let x = 0;
    for (const column of columns) {
      const width = Math.max(...column.map((node) => textWidth(labelOf(node))));
      const offset = ((tallest - column.length) * (NODE_HEIGHT + ROW_GAP)) / 2;
      column.forEach((node, i) => {
        placed.set(node.id, { x, y: offset + i * (NODE_HEIGHT + ROW_GAP), w: width, node });
      });
      x += width + COLUMN_GAP;
    }
    return { placed, columns };
  }

  // ---- Drawing ----------------------------------------------------------

  /**
   * @param {string} name
   * @param {Record<string, string | number>} attributes
   * @param {Element} [parent]
   */
  function el(name, attributes, parent) {
    const element = document.createElementNS(SVG, name);
    for (const [key, value] of Object.entries(attributes)) {
      element.setAttribute(key, String(value));
    }
    parent?.appendChild(element);
    return element;
  }

  function draw() {
    viewport.replaceChildren();
    if (!view.model) {
      return;
    }
    const { nodes, edges } = visibleGraph();
    const { placed, columns } = layout(nodes, edges);
    view.layout = placed;

    const defs = el('defs', {}, viewport);
    const marker = el(
      'marker',
      {
        id: 'arrow',
        viewBox: '0 0 10 10',
        refX: 9,
        refY: 5,
        markerWidth: 7,
        markerHeight: 7,
        orient: 'auto-start-reverse',
      },
      defs,
    );
    el('path', { d: 'M0,0 L10,5 L0,10 z', class: 'arrowhead' }, marker);

    for (const column of columns) {
      const first = placed.get(column[0].id);
      const title = el('text', { x: first.x, y: first.y - 10, class: 'column-title' }, viewport);
      title.textContent = `${KIND_LABELS[column[0].kind] ?? column[0].kind} (${column.length})`;
    }

    const related = view.selected ? neighbourhood(view.selected, 1) : null;
    const query = view.query.toLowerCase();

    const edgeLayer = el('g', { class: 'edges' }, viewport);
    for (const edge of edges) {
      const from = placed.get(edge.from);
      const to = placed.get(edge.to);
      const forward = from.x < to.x;
      const x1 = forward ? from.x + from.w : from.x;
      const x2 = forward ? to.x : to.x + to.w;
      const y1 = from.y + NODE_HEIGHT / 2;
      const y2 = to.y + NODE_HEIGHT / 2;
      let d;
      if (from.x === to.x) {
        // Same column: a loop out to the right.
        const bulge = from.x + from.w + 40 + Math.abs(y2 - y1) * 0.15;
        d = `M${from.x + from.w},${y1} C${bulge},${y1} ${bulge},${y2} ${to.x + to.w},${y2}`;
      } else {
        const dx = Math.max(40, Math.abs(x2 - x1) / 2) * (forward ? 1 : -1);
        d = `M${x1},${y1} C${x1 + dx},${y1} ${x2 - dx},${y2} ${x2},${y2}`;
      }
      const active = view.selected !== null && (edge.from === view.selected || edge.to === view.selected);
      const path = el(
        'path',
        {
          d,
          class: [
            'edge',
            `edge-${edge.kind}`,
            edge.confidence === 'possible' ? 'possible' : '',
            active ? 'active' : '',
            view.selected && !active ? 'dim' : '',
          ].join(' '),
          'marker-end': 'url(#arrow)',
        },
        edgeLayer,
      );
      const title = el('title', {}, path);
      title.textContent = `${labelOf(from.node)} ${edge.kind} ${labelOf(to.node)}${edge.confidence === 'possible' ? ' (possible)' : ''}`;
    }

    const nodeLayer = el('g', { class: 'nodes' }, viewport);
    for (const { x, y, w, node } of placed.values()) {
      const label = labelOf(node);
      const matches = query !== '' && (label.toLowerCase().includes(query) || node.id.toLowerCase().includes(query));
      const group = el(
        'g',
        {
          class: [
            'node',
            `kind-${node.kind}`,
            node.id === view.selected ? 'selected' : '',
            related && !related.has(node.id) ? 'dim' : '',
            matches ? 'match' : '',
            query !== '' && !matches ? 'faint' : '',
          ].join(' '),
          transform: `translate(${x},${y})`,
          tabindex: 0,
          role: 'button',
          'aria-label': `${node.kind} ${label}`,
        },
        nodeLayer,
      );
      group.dataset.id = node.id;
      el('rect', { width: w, height: NODE_HEIGHT, rx: 5 }, group);
      el('rect', { width: 4, height: NODE_HEIGHT, rx: 2, class: 'stripe' }, group);
      const text = el('text', { x: 11, y: NODE_HEIGHT / 2 + 4 }, group);
      text.textContent = label.length > 34 ? `${label.slice(0, 33)}…` : label;
      const title = el('title', {}, group);
      title.textContent = `${node.kind}: ${node.id}`;
    }

    applyTransform();
    if (view.fitPending && placed.size > 0) {
      view.fitPending = false;
      fit();
    }
  }

  function applyTransform() {
    const { x, y, k } = view.transform;
    viewport.setAttribute('transform', `translate(${x},${y}) scale(${k})`);
  }

  function fit() {
    const box = viewport.getBBox();
    const width = stage.clientWidth;
    const height = stage.clientHeight;
    if (!box.width || !width || !height) {
      return;
    }
    const k = Math.min(1.4, Math.max(0.15, Math.min((width - 24) / box.width, (height - 24) / box.height)));
    view.transform = {
      k,
      x: (width - box.width * k) / 2 - box.x * k,
      y: (height - box.height * k) / 2 - box.y * k,
    };
    applyTransform();
  }

  /** @param {string} id */
  function centerOn(id) {
    const spot = view.layout.get(id);
    if (!spot) {
      return;
    }
    const { k } = view.transform;
    view.transform.x = stage.clientWidth / 2 - (spot.x + spot.w / 2) * k;
    view.transform.y = stage.clientHeight / 2 - (spot.y + NODE_HEIGHT / 2) * k;
    applyTransform();
  }

  // ---- Details ----------------------------------------------------------

  function showDetails() {
    const node = view.selected ? nodesById().get(view.selected) : null;
    if (!node) {
      details.hidden = true;
      details.replaceChildren();
      return;
    }
    const byId = nodesById();
    details.hidden = false;
    details.replaceChildren();

    const head = document.createElement('div');
    head.className = 'details-head';
    const kind = document.createElement('span');
    kind.className = `badge kind-${node.kind}`;
    kind.textContent = node.kind;
    const name = document.createElement('strong');
    name.textContent = labelOf(node);
    const close = button('✕', 'Close', () => select(null));
    close.classList.add('close');
    head.append(kind, name, close);
    details.append(head);

    const loc = locOf(node);
    const actions = document.createElement('div');
    actions.className = 'details-actions';
    if (loc) {
      actions.append(
        button(`${loc.file}${loc.line ? `:${loc.line}` : ''}`, 'Open the source', () => openSource(loc), 'link'),
      );
    }
    actions.append(
      button(
        view.focus ? 'Show all' : 'Focus',
        view.focus ? 'Show the whole graph' : `Only what is within ${FOCUS_DEPTH} steps`,
        () => {
          view.focus = !view.focus;
          view.fitPending = true;
          render();
        },
      ),
    );
    details.append(actions);

    if (node.expression && node.kind !== 'binding' && node.kind !== 'handler') {
      const code = document.createElement('code');
      code.textContent = node.expression;
      details.append(code);
    }

    const outgoing = view.model.edges.filter((edge) => edge.from === node.id);
    const incoming = view.model.edges.filter((edge) => edge.to === node.id);
    details.append(
      relationList('Depends on', outgoing, (edge) => edge.to, byId),
      relationList('Used by', incoming, (edge) => edge.from, byId),
    );
  }

  /**
   * @param {string} title
   * @param {any[]} edges
   * @param {(edge: any) => string} other
   * @param {Map<string, any>} byId
   */
  function relationList(title, edges, other, byId) {
    const section = document.createElement('section');
    const heading = document.createElement('h3');
    heading.textContent = `${title} (${edges.length})`;
    section.append(heading);
    const list = document.createElement('ul');
    for (const edge of edges.slice(0, 200)) {
      const target = byId.get(other(edge));
      const item = document.createElement('li');
      const kind = document.createElement('span');
      kind.className = `relation edge-text-${edge.kind}`;
      kind.textContent = edge.kind + (edge.confidence === 'possible' ? '?' : '');
      item.append(
        kind,
        button(
          target ? labelOf(target) : other(edge),
          target ? `${target.kind}: ${target.id}` : other(edge),
          () => {
            select(other(edge));
            centerOn(other(edge));
          },
          'link',
        ),
      );
      list.append(item);
    }
    section.append(list);
    return section;
  }

  /**
   * @param {string} text
   * @param {string} title
   * @param {() => void} onClick
   * @param {string} [className]
   */
  function button(text, title, onClick, className) {
    const element = document.createElement('button');
    element.textContent = text;
    element.title = title;
    if (className) {
      element.className = className;
    }
    element.addEventListener('click', onClick);
    return element;
  }

  /** @param {any} loc */
  function openSource(loc) {
    vscode.postMessage({ type: 'open', loc });
  }

  /** @param {string | null} id */
  function select(id) {
    view.selected = id;
    if (!id) {
      view.focus = false;
    }
    render();
  }

  // ---- Chrome -----------------------------------------------------------

  function renderKinds() {
    const container = $('kinds');
    container.replaceChildren();
    const counts = view.model?.summary?.counts ?? {};
    for (const kind of KINDS) {
      const count = counts[kind] ?? (view.model?.nodes ?? []).filter((node) => node.kind === kind).length;
      if (!count) {
        continue;
      }
      const chip = document.createElement('button');
      chip.className = `chip kind-${kind}${view.kinds.has(kind) ? ' on' : ''}`;
      chip.textContent = `${KIND_LABELS[kind]} ${count}`;
      chip.setAttribute('aria-pressed', String(view.kinds.has(kind)));
      chip.addEventListener('click', () => {
        if (view.kinds.has(kind)) {
          view.kinds.delete(kind);
        } else {
          view.kinds.add(kind);
        }
        vscode.setState({ ...vscode.getState(), kinds: [...view.kinds] });
        view.focus = false;
        view.fitPending = true;
        render();
      });
      container.append(chip);
    }
  }

  function renderSummary() {
    const summary = $('summary');
    const model = view.model;
    if (!model) {
      summary.textContent = '';
      return;
    }
    const unresolved = model.unresolved?.length ?? model.summary?.unresolved ?? 0;
    summary.textContent = `${model.nodes.length} nodes · ${model.edges.length} relationships · ${unresolved} unresolved`;
    summary.classList.toggle('warn', unresolved > 0);
    summary.title = unresolved
      ? model.unresolved
          .slice(0, 20)
          .map((entry) => `${entry.from ?? ''} → ${entry.name ?? entry.reason ?? JSON.stringify(entry)}`)
          .join('\n')
      : `Generated ${model.generatedAt ?? ''}`;
  }

  function render() {
    renderKinds();
    renderSummary();
    draw();
    showDetails();
  }

  // ---- Events -----------------------------------------------------------

  window.addEventListener('message', (event) => {
    const message = event.data;
    if (message?.type !== 'state') {
      return;
    }

    projectSelect.hidden = (message.projects?.length ?? 0) < 2;
    projectSelect.replaceChildren(
      ...(message.projects ?? []).map((project) => {
        const option = document.createElement('option');
        option.value = project.root;
        option.textContent = project.label;
        option.selected = project.root === message.root;
        return option;
      }),
    );

    if (message.loading) {
      status.textContent = 'Loading the application model…';
      status.className = 'status';
    } else if (message.error) {
      status.textContent = message.error;
      status.className = 'status error';
    } else {
      status.textContent = '';
      status.className = 'status';
    }

    if (message.model && message.model !== view.model) {
      const firstModel = view.model === null;
      view.model = message.model;
      if (view.selected && !view.model.nodes.some((node) => node.id === view.selected)) {
        view.selected = null;
        view.focus = false;
      }
      view.fitPending = firstModel || view.fitPending;
      render();
    } else if (!message.model && !message.loading) {
      view.model = null;
      render();
    }
  });

  viewport.addEventListener('click', (event) => {
    const group = /** @type {Element} */ (event.target).closest('.node');
    if (group instanceof SVGGElement && group.dataset.id) {
      select(group.dataset.id === view.selected ? null : group.dataset.id);
    }
  });
  viewport.addEventListener('dblclick', (event) => {
    const group = /** @type {Element} */ (event.target).closest('.node');
    const node = group instanceof SVGGElement && group.dataset.id ? nodesById().get(group.dataset.id) : null;
    const loc = node && locOf(node);
    if (loc) {
      openSource(loc);
    }
  });
  viewport.addEventListener('keydown', (event) => {
    const group = /** @type {Element} */ (event.target).closest('.node');
    if (event.key === 'Enter' && group instanceof SVGGElement && group.dataset.id) {
      select(group.dataset.id);
    }
  });
  stage.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      select(null);
    }
  });

  let drag = null;
  svg.addEventListener('pointerdown', (event) => {
    if (/** @type {Element} */ (event.target).closest('.node')) {
      return;
    }
    drag = { x: event.clientX, y: event.clientY, start: { ...view.transform } };
    svg.setPointerCapture(event.pointerId);
    svg.classList.add('dragging');
  });
  svg.addEventListener('pointermove', (event) => {
    if (drag) {
      view.transform.x = drag.start.x + event.clientX - drag.x;
      view.transform.y = drag.start.y + event.clientY - drag.y;
      applyTransform();
    }
  });
  svg.addEventListener('pointerup', () => {
    drag = null;
    svg.classList.remove('dragging');
  });
  svg.addEventListener(
    'wheel',
    (event) => {
      event.preventDefault();
      const rect = svg.getBoundingClientRect();
      const px = event.clientX - rect.left;
      const py = event.clientY - rect.top;
      const { x, y, k } = view.transform;
      const next = Math.min(3, Math.max(0.1, k * Math.exp(-event.deltaY * 0.0015)));
      view.transform = { k: next, x: px - ((px - x) * next) / k, y: py - ((py - y) * next) / k };
      applyTransform();
    },
    { passive: false },
  );

  search.addEventListener('input', () => {
    view.query = search.value.trim();
    draw();
  });
  search.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || !view.query) {
      return;
    }
    const query = view.query.toLowerCase();
    const nodes = view.model?.nodes ?? [];
    // An exact name first, then a name that contains it, then an id.
    const hit =
      nodes.find((node) => labelOf(node).toLowerCase() === query) ??
      nodes.find((node) => labelOf(node).toLowerCase().includes(query)) ??
      nodes.find((node) => node.id.toLowerCase().includes(query));
    if (hit) {
      if (!view.layout.has(hit.id)) {
        view.kinds.add(hit.kind);
      }
      select(hit.id);
      centerOn(hit.id);
    }
  });

  projectSelect.addEventListener('change', () => {
    view.selected = null;
    view.focus = false;
    view.fitPending = true;
    vscode.postMessage({ type: 'selectProject', root: projectSelect.value });
  });
  $('fit').addEventListener('click', fit);
  $('refresh').addEventListener('click', () => vscode.postMessage({ type: 'refresh' }));
  $('expand').addEventListener('click', () => vscode.postMessage({ type: 'openPanel' }));
  new ResizeObserver(() => {
    if (view.fitPending) {
      draw();
    }
  }).observe(stage);

  vscode.postMessage({ type: 'ready' });
})();
