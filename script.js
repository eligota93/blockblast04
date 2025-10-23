/* Block Blast – HTML/CSS/JS
   Mobile & Desktop drag-drop, scoring, 3×3 clears, combos, sounds, high score.
*/

(() => {
  const BOARD_SIZE = 9;
  const CELL_COUNT = BOARD_SIZE * BOARD_SIZE;

  // Colors for pieces
  const COLORS = [
    ['#6fd0ff','#409fce'],
    ['#9effa9','#3fb763'],
    ['#ffd782','#ffad3b'],
    ['#ffa0c2','#e1528f'],
    ['#c3b3ff','#8266ff'],
    ['#a9ffe6','#35c9a4'],
  ];

  // Shape definitions as compact strings (rows separated by /)
  // Use sizes up to 5x5; trimming empty rows/cols is allowed in parser.
  const SHAPES = [
    '1',               // single
    '11',              // domino
    '111',             // 3 line
    '1111',            // 4 line
    '11111',           // 5 line (rare)
    '11/11',           // 2x2 square
    '10/10/11',        // L3
    '10/10/10/11',     // L4
    '01/01/11',        // J3
    '01/01/01/11',     // J4
    '010/111',         // T
    '110/011',         // Z
    '011/110',         // S
    '111/010',         // plus-ish
    '111/111/111',     // 3x3 full (big piece)
    '010/111/010',     // cross
    '11/01/01',        // small L
    '01/11/10',        // small S
    '10/11/01',        // small Z
    '111/001/001',     // long L5 variant
  ];

  // Rarity weights (same length as SHAPES; larger = more common)
  const WEIGHTS = [
    8,7,7,6,2,6,5,4,5,4,5,4,4,3,1,3,5,5,5,2
  ];

  // DOM
  const $board   = document.getElementById('board');
  const $pieces  = document.getElementById('pieces');
  const $score   = document.getElementById('score');
  const $best    = document.getElementById('best');
  const $btnNew  = document.getElementById('btn-new');
  const $btnMute = document.getElementById('btn-mute');
  const $btnFull = document.getElementById('btn-full');
  const $overlay = document.getElementById('overlay');
  const $aria    = document.getElementById('aria-live');
  const $modalGO = document.getElementById('modal-gameover');
  const $btnRestart = document.getElementById('btn-restart');

  // State
  let grid = new Array(CELL_COUNT).fill(0); // 0 empty, 1 filled
  let score = 0;
  let best = Number(localStorage.getItem('bb_best') || 0);
  let bag = []; // current 3 pieces (objects)
  let dragging = null; // { pieceEl, ghostEl, shape, colorIdx, offset, origin, size }
  let muted = localStorage.getItem('bb_muted') === '1';
  let lastPointer = {x:0,y:0};

  $best.textContent = best.toString();
  updateMuteButton();

  // Build board cells
  const cells = [];
  for (let i=0;i<CELL_COUNT;i++){
    const d = document.createElement('div');
    d.className = 'cell';
    d.setAttribute('role','gridcell');
    d.dataset.index = i;
    $board.appendChild(d);
    cells.push(d);
  }

  // Utility helpers
  const idx = (r,c)=> r*BOARD_SIZE + c;
  const rcOf = i => [Math.floor(i/BOARD_SIZE), i%BOARD_SIZE];
  const clamp = (v,min,max)=>Math.max(min,Math.min(max,v));

  // Parse shape string to coords [{r,c}]
  function parseShape(str){
    const rows = str.split('/').map(s=>s.trim());
    // Trim empty columns
    const w = Math.max(...rows.map(r=>r.length));
    let minC=w, maxC=0;
    rows.forEach(r=>{
      for(let c=0;c<r.length;c++){
        if(r[c]==='1'){ minC=Math.min(minC,c); maxC=Math.max(maxC,c); }
      }
    });
    if(minC>maxC){ minC=0; maxC=w-1; }
    const out=[];
    rows.forEach((r,row)=>{
      for(let c=minC;c<=maxC;c++){
        if((rows[row][c]||'0')==='1') out.push({r:row, c:c-minC});
      }
    });
    // Normalize to start at (0,0)
    const minR = Math.min(...out.map(o=>o.r));
    const minCc = Math.min(...out.map(o=>o.c));
    out.forEach(o=>{ o.r-=minR; o.c-=minCc; });
    // width/height
    const h = Math.max(...out.map(o=>o.r))+1;
    const w2 = Math.max(...out.map(o=>o.c))+1;
    return {blocks:out, h, w:w2};
  }

  // Random shape (weighted)
  function randomShape(){
    const sum = WEIGHTS.reduce((a,b)=>a+b,0);
    let pick = Math.random()*sum;
    for(let i=0;i<SHAPES.length;i++){
      if(pick<WEIGHTS[i]) return parseShape(SHAPES[i]);
      pick-=WEIGHTS[i];
    }
    return parseShape(SHAPES[0]);
  }

  // Create a piece element from shape
function createPiece(){
  const shape = randomShape();
  const colorIdx = Math.floor(Math.random()*COLORS.length);

  const el = document.createElement('div');
  el.className = 'piece';
  el.tabIndex = 0;
  el.dataset.color = colorIdx;

  // make a grid with the exact shape bounds
  el.style.display = 'grid';
  el.style.gridTemplateColumns = `repeat(${shape.w}, 1fr)`;
  el.style.gridTemplateRows = `repeat(${shape.h}, 1fr)`;
  // prevent auto-packing from reordering the blocks
  el.style.gridAutoFlow = 'initial';

  // place each block at its (r,c) cell
  for (const b of shape.blocks) {
    const p = document.createElement('div');
    p.className = 'pblock';
    const [c1,c2] = COLORS[colorIdx];
    p.style.background = `linear-gradient(180deg, ${c1}, ${c2})`;
    // explicit cell position (1-based)
    p.style.gridColumn = String(b.c + 1);
    p.style.gridRow = String(b.r + 1);
    el.appendChild(p);
  }

  el.__shape = shape;
  el.__colorIdx = colorIdx;
  enableDrag(el);
  return el;
}


  function refillBag(){
    $pieces.innerHTML='';
    bag = [createPiece(),createPiece(),createPiece()];
    bag.forEach(el=>$pieces.appendChild(el));
  }

  // Fit check for placing shape with top-left at (r,c)
  function canPlace(shape, r, c){
    for(const b of shape.blocks){
      const rr = r + b.r;
      const cc = c + b.c;
      if(rr<0 || cc<0 || rr>=BOARD_SIZE || cc>=BOARD_SIZE) return false;
      if(grid[idx(rr,cc)]===1) return false;
    }
    return true;
  }

  // Apply place
  function place(shape, r, c, colorIdx){
    for(const b of shape.blocks){
      const rr=r+b.r, cc=c+b.c;
      grid[idx(rr,cc)]=1;
      paintCell(rr,cc,colorIdx);
    }
  }

  function paintCell(r,c,colorIdx){
    const cell = cells[idx(r,c)];
    cell.style.background = `linear-gradient(180deg, ${COLORS[colorIdx][0]}, ${COLORS[colorIdx][1]})`;
    cell.style.borderColor = '#2a3e52';
  }

  function clearCell(r,c){
    const cell = cells[idx(r,c)];
    cell.style.background = 'var(--cell)';
    cell.style.borderColor = '#1c2c3a';
  }

  function addScore(n){
    score += n;
    $score.textContent = score.toString();
    if(score>best){
      best=score;
      localStorage.setItem('bb_best', String(best));
      $best.textContent = best.toString();
    }
  }

  // Lines and 3×3 boxes clear detection
  function checkClears(){
    const rowsToClear=[], colsToClear=[], boxesToClear=[];
    // rows
    for(let r=0;r<BOARD_SIZE;r++){
      let full=true;
      for(let c=0;c<BOARD_SIZE;c++){
        if(grid[idx(r,c)]===0){ full=false; break; }
      }
      if(full) rowsToClear.push(r);
    }
    // cols
    for(let c=0;c<BOARD_SIZE;c++){
      let full=true;
      for(let r=0;r<BOARD_SIZE;r++){
        if(grid[idx(r,c)]===0){ full=false; break; }
      }
      if(full) colsToClear.push(c);
    }
    // 3x3 boxes
    for(let br=0;br<3;br++){
      for(let bc=0;bc<3;bc++){
        let full=true;
        for(let r=0;r<3;r++){
          for(let c=0;c<3;c++){
            if(grid[idx(br*3+r, bc*3+c)]===0){ full=false; break; }
          }
          if(!full) break;
        }
        if(full) boxesToClear.push({br,bc});
      }
    }
    return {rowsToClear, colsToClear, boxesToClear};
  }

  function performClears(info){
    const {rowsToClear, colsToClear, boxesToClear} = info;
    const cellsToClear = new Set();
    rowsToClear.forEach(r=>{
      for(let c=0;c<BOARD_SIZE;c++) cellsToClear.add(idx(r,c));
    });
    colsToClear.forEach(c=>{
      for(let r=0;r<BOARD_SIZE;r++) cellsToClear.add(idx(r,c));
    });
    boxesToClear.forEach(({br,bc})=>{
      for(let r=0;r<3;r++) for(let c=0;c<3;c++)
        cellsToClear.add(idx(br*3+r, bc*3+c));
    });

    if(cellsToClear.size===0) return 0;

    // visual flash
    cellsToClear.forEach(i=>{
      cells[i].classList.add('valid');
      setTimeout(()=>cells[i].classList.remove('valid'), 140);
    });

    // scoring: base 10 per cleared line/box + 1 per cleared cell + combo multiplier
    const lines = rowsToClear.length + colsToClear.length + boxesToClear.length;
    const base = lines*10 + cellsToClear.size;
    const combo = lines>1 ? (1 + (lines-1)*0.5) : 1;
    const gained = Math.round(base*combo);

    setTimeout(()=>{
      cellsToClear.forEach(i=>{
        grid[i]=0;
        const [r,c]=rcOf(i);
        clearCell(r,c);
      });
      addScore(gained);
      sfx('clear', 0.15 + Math.min(lines,4)*0.05);
    }, 80);

    return gained;
  }

  function haveAnyValidMoves(){
    const pieceEls = [...$pieces.children];
    for(const pel of pieceEls){
      const shape = pel.__shape;
      for(let r=0;r<BOARD_SIZE;r++){
        for(let c=0;c<BOARD_SIZE;c++){
          if(canPlace(shape,r,c)) return true;
        }
      }
    }
    return false;
  }

  function gameOver(){
    $modalGO.classList.remove('hidden');
    announce('Game over. No valid moves left.');
  }

  function newGame(){
    // reset
    grid.fill(0);
    cells.forEach((_,i)=>{
      const [r,c]=rcOf(i); clearCell(r,c);
    });
    score=0; $score.textContent='0';
    refillBag();
    $modalGO.classList.add('hidden');
    announce('New game started');
  }

  // Drag and drop (mouse + touch + keyboard assist)
  function enableDrag(pieceEl){
    const pointerDown = (e)=>{
      if(e.button===1 || e.button===2) return; // ignore middle/right
      e.preventDefault();
      const pt = getPoint(e);
      lastPointer=pt;

      // Build ghost
      const g = pieceEl.cloneNode(true);
      g.classList.add('ghost');
      // scale ghost to match block size roughly cell size
      document.body.appendChild(g);

      dragging = {
        pieceEl, ghostEl:g, shape:pieceEl.__shape, colorIdx:pieceEl.__colorIdx,
        offset:{x:pt.x, y:pt.y}
      };
      pieceEl.style.opacity = '.35';
      sfx('pick', .07);
    };

    pieceEl.addEventListener('pointerdown', pointerDown, {passive:false});
  }

  function getPoint(e){
    if(e.touches && e.touches[0]){
      return {x:e.touches[0].clientX, y:e.touches[0].clientY};
    }
    return {x:e.clientX, y:e.clientY};
  }

  function onPointerMove(e){
    if(!dragging) return;
    const pt = getPoint(e);
    lastPointer=pt;
    positionGhost(dragging.ghostEl, pt.x, pt.y);

    const target = getBoardDropTarget(pt);
    highlightTarget(target);
  }

  function onPointerUp(e){
    if(!dragging) return;
    const pt = getPoint(e);
    const target = getBoardDropTarget(pt);

    // Clean drag visuals
    dragging.pieceEl.style.opacity = '1';
    dragging.ghostEl.remove();
    const pel = dragging.pieceEl;
    const shape = dragging.shape;
    const colorIdx = dragging.colorIdx;
    dragging=null;

    if(target && target.ok){
      place(shape, target.r, target.c, colorIdx);
      addScore(shape.blocks.length); // base points per placed block
      sfx('place', .09);
      if(navigator.vibrate) navigator.vibrate(10);

      // remove piece from tray
      pel.remove();
      // perform clears (with combo)
      const gained = performClears(checkClears());

      // if tray empty, refill
      if($pieces.children.length===0){
        setTimeout(refillBag, 140);
      } else {
        // if no valid moves, game over
        setTimeout(()=>{
          if(!haveAnyValidMoves()){
            gameOver();
          }
        }, 60);
      }
    }else{
      // bounce / reject
      if(navigator.vibrate) navigator.vibrate([10,40,20]);
      flashReject();
      sfx('error', .06);
    }
    clearHighlights();
  }

  function positionGhost(el, x, y){
    el.style.transform = `translate(${x- el.offsetWidth/2}px, ${y- el.offsetHeight/2}px)`;
  }

function getBoardDropTarget(pt){
  const rect = $board.getBoundingClientRect();
  if (pt.x < rect.left || pt.x > rect.right || pt.y < rect.top || pt.y > rect.bottom) return null;

  const cellW = rect.width / BOARD_SIZE;
  const cellH = rect.height / BOARD_SIZE;

  // Cell under the pointer
  let c = Math.floor((pt.x - rect.left) / cellW);
  let r = Math.floor((pt.y - rect.top) / cellH);

  // Anchor piece by its TOP-LEFT and clamp so it always fits
  const shape = dragging.shape;
  r = clamp(r, 0, BOARD_SIZE - shape.h);
  c = clamp(c, 0, BOARD_SIZE - shape.w);

  const ok = canPlace(shape, r, c);
  return { ok, r, c };
}


  function clearHighlights(){
    cells.forEach(c=>c.classList.remove('hi','valid','bad'));
  }
function highlightTarget(target) {
  clearHighlights();
  if (!target) return;

  const { ok, r, c } = target;
  const shape = dragging.shape;

  // Highlight cells where the shape would land
  for (const b of shape.blocks) {
    const rr = r + b.r;
    const cc = c + b.c;
    if (rr < 0 || cc < 0 || rr >= BOARD_SIZE || cc >= BOARD_SIZE) continue;
    const cell = cells[idx(rr, cc)];
    cell.classList.add('hi');
    cell.classList.add(ok ? 'valid' : 'bad');
  }

  // 🔹 Snap the ghost visually to align with the top-left of the placement
  if (dragging && target) {
    const rect = $board.getBoundingClientRect();
    const cellW = rect.width / BOARD_SIZE;
    const cellH = rect.height / BOARD_SIZE;

    // Position ghost centered over its target placement area
    const gx = rect.left + (c + shape.w / 2) * cellW;
    const gy = rect.top + (r + shape.h / 2) * cellH;

    positionGhost(dragging.ghostEl, gx, gy);
  }
}


  function flashReject(){
    $board.animate([{filter:'brightness(1)'},{filter:'brightness(0.75)'},{filter:'brightness(1)'}],{duration:180});
  }

  // SFX using WebAudio (tiny bleeps)
  let ac=null;
  function sfx(kind, dur=0.08){
    if(muted) return;
    try{
      if(!ac) ac = new (window.AudioContext || window.webkitAudioContext)();
      const o = ac.createOscillator();
      const g = ac.createGain();
      o.connect(g).connect(ac.destination);
      let f=600;
      if(kind==='pick') f=520;
      if(kind==='place') f=740;
      if(kind==='clear') f=420;
      if(kind==='error') f=200;
      o.type = 'triangle';
      o.frequency.setValueAtTime(f, ac.currentTime);
      g.gain.setValueAtTime(.0001, ac.currentTime);
      g.gain.exponentialRampToValueAtTime(.12, ac.currentTime+0.01);
      g.gain.exponentialRampToValueAtTime(.0001, ac.currentTime+dur);
      o.start();
      o.stop(ac.currentTime+dur+0.01);
    }catch(e){}
  }

  // Buttons
  $btnNew.addEventListener('click', newGame);
  $btnRestart.addEventListener('click', newGame);

  $btnMute.addEventListener('click', ()=>{
    muted = !muted;
    localStorage.setItem('bb_muted', muted ? '1':'0');
    updateMuteButton();
  });

  function updateMuteButton(){
    $btnMute.textContent = muted ? '🔈' : '🔊';
    $btnMute.title = muted ? 'Sound: Off' : 'Sound: On';
  }

  $btnFull.addEventListener('click', ()=>{
    const el = document.documentElement;
    if(!document.fullscreenElement){
      el.requestFullscreen?.();
    }else{
      document.exitFullscreen?.();
    }
  });

  // Global pointer handling
  window.addEventListener('pointermove', onPointerMove, {passive:false});
  window.addEventListener('pointerup', onPointerUp, {passive:false});
  window.addEventListener('touchmove', onPointerMove, {passive:false});
  window.addEventListener('touchend', onPointerUp, {passive:false});

  // Keyboard (accessibility): focus a piece then press Enter to "pick", arrows to move preview, Enter to drop
  let kbPreview=null;
  window.addEventListener('keydown', (e)=>{
    const focusPiece = document.activeElement && document.activeElement.classList.contains('piece') ? document.activeElement : null;
    if(focusPiece && (e.key==='Enter' || e.key===' ')){
      e.preventDefault();
      // start a preview in middle of board
      const rect = $board.getBoundingClientRect();
      const pt = {x: rect.left + rect.width/2, y: rect.top + rect.height/2};
      // fake drag
      const g = focusPiece.cloneNode(true);
      g.classList.add('ghost');
      document.body.appendChild(g);
      dragging = {pieceEl:focusPiece, ghostEl:g, shape:focusPiece.__shape, colorIdx:focusPiece.__colorIdx};
      positionGhost(g, pt.x, pt.y);
      kbPreview = {r:3, c:3};
      highlightTarget({ok:canPlace(dragging.shape, kbPreview.r, kbPreview.c), r:kbPreview.r, c:kbPreview.c});
      return;
    }
    if(dragging && kbPreview){
      if(['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.key)){
        e.preventDefault();
        if(e.key==='ArrowUp') kbPreview.r--;
        if(e.key==='ArrowDown') kbPreview.r++;
        if(e.key==='ArrowLeft') kbPreview.c--;
        if(e.key==='ArrowRight') kbPreview.c++;
        kbPreview.r = clamp(kbPreview.r, -3, BOARD_SIZE-1);
        kbPreview.c = clamp(kbPreview.c, -3, BOARD_SIZE-1);
        highlightTarget({ok:canPlace(dragging.shape, kbPreview.r, kbPreview.c), r:kbPreview.r, c:kbPreview.c});
      }else if(e.key==='Enter' || e.key===' '){
        e.preventDefault();
        const ok = canPlace(dragging.shape, kbPreview.r, kbPreview.c);
        // finalize
        dragging.pieceEl.style.opacity='1';
        dragging.ghostEl.remove();
        const pel = dragging.pieceEl;
        const shape=dragging.shape, colorIdx=dragging.colorIdx;
        dragging=null; kbPreview=null;
        if(ok){
          place(shape, kbPreview.r, kbPreview.c, colorIdx);
          addScore(shape.blocks.length);
          sfx('place', .09);
          pel.remove();
          const gained = performClears(checkClears());
          if($pieces.children.length===0) setTimeout(refillBag,140);
          else setTimeout(()=>{ if(!haveAnyValidMoves()) gameOver(); },60);
        }else{
          flashReject(); sfx('error', .06);
        }
        clearHighlights();
      }else if(e.key==='Escape'){
        dragging.pieceEl.style.opacity='1';
        dragging.ghostEl.remove();
        dragging=null; kbPreview=null; clearHighlights();
      }
    }
  });

  function announce(msg){
    $aria.textContent = msg;
  }

  // Initialize
  newGame();

})();
