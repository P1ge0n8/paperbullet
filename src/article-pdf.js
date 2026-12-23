import { domToForeignObjectSvg } from 'modern-screenshot';
import { createPageImagePdf } from './article-pdf-document';
import { photoCrop, photoPlacement } from './article-pdf-layout';

// Take measurements after eager image decoding, before the SVG renderer can
// reflow the grid. Use one coordinate system for the header, story and footer.
const sections = [
 '.projection-index__title', '.projection-index__subtitle', '.language-trigger',
 '.workspace-nav', '.bounce-sidebar__dot', '.reader-topline', '.article-heading',
 '.reader-aside', '.article-body > *', '.next-story', '.next-story > svg', '.editorial-footer',
].join(',');

function relativeBox(element, origin) {
 const { left, right, top, bottom, width, height } = element.getBoundingClientRect();
 return { left: left-origin.left, right: right-origin.left, top: top-origin.top,
  bottom: bottom-origin.top, width, height };
}

// Capture the on-photo byline before the image row is cleared from the SVG.
function photoCredit(image, origin) {
 const label = image.parentElement.querySelector('.reading-image__credit');
 if (!label) return null;
 const { left, top, height } = relativeBox(label, origin);
 const { color, fontWeight, fontSize, fontFamily, letterSpacing } = getComputedStyle(label);
 return { text: label.textContent, x: left, y: top + height / 2, color, letterSpacing, font: [fontWeight, fontSize, fontFamily].join(' ') };
}

async function snapshotWorkspace(workspace, exportLabel, signal) {
 const width = Math.ceil(workspace.getBoundingClientRect().width);
 const host = document.createElement('div');
 host.inert = true;
 host.setAttribute('aria-hidden', 'true');
 Object.assign(host.style, {
  position: 'fixed', right: '100%', top: '0', width: width + 'px', pointerEvents: 'none',
 });
 const copy = workspace.cloneNode(true);
 host.append(copy);
 for (const el of copy.querySelectorAll('.workspace-header, .workspace-nav, .reader-aside')) {
  el.style.position = 'relative';
  el.style.top = 'auto';
 }
 copy.style.position = 'relative';
 copy.querySelector('.reading-progress').remove();
 copy.querySelector('.page-arrival').style.animation = 'none';
 const button = copy.querySelector('.article-pdf-export button');
 button.disabled = false;
 button.removeAttribute('aria-busy');
 button.querySelector('span').textContent = exportLabel;
 copy.querySelector('.pdf-export-error')?.remove();
 const images = [...copy.querySelectorAll('img')];
 images.forEach(image => { image.loading = 'eager'; });
 document.body.append(host);
 try {
  copy.querySelector('.workspace-nav').scrollLeft = workspace.querySelector('.workspace-nav').scrollLeft;
  await Promise.all([document.fonts.ready, ...images.map(image => image.decode())]);
  signal.throwIfAborted();
  const byline = copy.querySelector('.publication-meta');
  if (byline.getBoundingClientRect().height <= parseFloat(getComputedStyle(byline).lineHeight) + 1) {
   byline.style.flexWrap = 'nowrap';
   byline.style.whiteSpace = 'nowrap';
  }
  const origin = copy.getBoundingClientRect();
  const height = Math.ceil(Math.max(copy.scrollHeight, origin.height));
  const background = getComputedStyle(copy).backgroundColor;
  const boxes = [...copy.querySelectorAll(sections)].map(el => relativeBox(el, origin));
  const photos = images.map(image => {
   const box = relativeBox(image, origin);
   const { objectFit, objectPosition } = getComputedStyle(image);
   const crop = photoCrop(image.naturalWidth, image.naturalHeight, box.width, box.height, objectFit, objectPosition);
   return { image, box, crop, credit: photoCredit(image, origin), logo: image.matches('.projection-index__brand img') };
  });
  // Reserve the measured space, but never send the photographs through an
  // SVG data URL. This also keeps the zoom buttons out of the printed sheet.
  const rows = [...copy.querySelectorAll('.reading-image')].map(row => [row, row.getBoundingClientRect().height]);
  for (const [row, rowHeight] of rows) {
   row.style.height = rowHeight + 'px';
   row.replaceChildren();
  }
  const navOffset = copy.querySelector('.workspace-nav').scrollLeft;
  const svg = await domToForeignObjectSvg(copy, {
   width, height, scale: 1, backgroundColor: background,
   features: { restoreScrollPosition: false },
   fetch: { requestInit: { signal, cache: 'force-cache' } },
   filter: node => !node.matches?.('.skip-link, img'),
  });
  const content = svg.querySelector('foreignObject');
  // WebKit paints positioned descendants outside the scaled foreignObject.
  // Keep the horizontal menu's scroll offset in normal flow instead.
  const menu = content.querySelector('.bounce-sidebar');
  menu.style.position = 'static';
  menu.style.marginLeft = -navOffset + 'px';
  const nodes = [...content.querySelectorAll(sections)];
  if (nodes.length !== boxes.length) throw new Error('Incomplete article layout');
  const blocks = nodes.map((node, index) => ({node, box: boxes[index]}))
   .filter(({box}) => box.height > 0 && box.width > 0);
  for (const {node, box} of blocks) {
   // The measured rectangle already includes the effects of margins and the grid.
   node.remove();
   node.style.cssText += ';margin:0!important;position:static!important;transform:none!important;box-sizing:border-box;width:100%!important;';
   if (node.matches('.projection-index__subtitle')) {
    // The wordmark scales its single 1em line to match the Chinese title.
    node.style.fontSize = node.style.lineHeight = box.height + 'px';
    node.style.letterSpacing = '.06em';
   }
  }
  content.remove();
  return { width, height, background, svg, blocks, photos };
 } finally {
  host.remove();
 }
}

// Each band receives only its visible blocks, relative to its own origin.
// A paragraph crossing a band boundary resumes at a negative y coordinate.
function renderBand(snapshot, top, height, scale) {
 const { width, blocks } = snapshot;
 const svg = snapshot.svg.cloneNode(true);
 for (const {node, box} of blocks) {
  if (box.bottom <= top || box.top >= top + height) continue;
  const region = document.createElementNS(svg.namespaceURI, 'foreignObject');
  region.setAttribute('x', box.left);
  region.setAttribute('y', box.top - top);
  region.setAttribute('width', box.width);
  region.setAttribute('height', box.height);
  region.setAttribute('overflow', 'visible');
  region.append(node);
  svg.append(region);
 }
 svg.setAttribute('width', String(width*scale));
 svg.setAttribute('height', String(height*scale));
 svg.setAttribute('viewBox', '0 0 '+width+' '+height);
 return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(svg));
}

async function renderStrip(snapshot, top, height, scale) {
 const canvas = document.createElement('canvas');
 canvas.width = Math.round(snapshot.width * scale);
 const offset = Math.round(top * scale);
 canvas.height = Math.round((top + height) * scale) - offset;
 const image = new Image();
 try {
  image.src = renderBand(snapshot, top, height, scale);
  await image.decode();
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = snapshot.background;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  for (const photo of snapshot.photos) {
   const placement = photoPlacement(photo.box, scale, offset, canvas.height);
   if (!placement) continue;
   // The canvas clips to the band. Keep the same source crop on both sides.
   if (photo.logo) {
    const [x, y, w, h] = placement;
    ctx.save();
    ctx.beginPath();
    ctx.arc(x + w / 2, y + h / 2, Math.min(w, h) * .465, 0, Math.PI * 2);
    ctx.clip();
    ctx.globalCompositeOperation = 'multiply';
   }
   ctx.drawImage(photo.image, ...photo.crop, ...placement);
   if (photo.logo) ctx.restore();
   if (photo.credit) {
    const { text, x, y, color, font, letterSpacing } = photo.credit;
    ctx.save();
    ctx.setTransform(scale, 0, 0, scale, 0, -offset);
    ctx.font = font;
    ctx.letterSpacing = letterSpacing;
    ctx.textBaseline = 'middle';
    ctx.fillStyle = color;
    ctx.shadowColor = 'rgba(0,0,0,.65)';
    ctx.shadowBlur = 2 * scale;
    ctx.shadowOffsetY = scale;
    ctx.fillText(text, x, y);
    ctx.restore();
   }
  }
  const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.96));
  if (!blob) throw new Error('Unable to render page image');
  return new Uint8Array(await blob.arrayBuffer());
 } finally {
  canvas.width = canvas.height = 0;
 }
}

export async function createArticlePdf({workspace, title, author, locale, exportLabel}, signal) {
 signal.throwIfAborted();
 const snapshot = await snapshotWorkspace(workspace, exportLabel, signal);
 signal.throwIfAborted();
 const { width, height } = snapshot;
 const pdf = await createPageImagePdf({width, height, title, author, locale});
 const scale = Math.min(2, 4096 / width);
 const stripHeight = Math.floor(2048 / scale);
 for (let top = 0; top < height; top += stripHeight) {
  signal.throwIfAborted();
  const size = Math.min(stripHeight, height - top);
  const jpeg = await renderStrip(snapshot, top, size, scale);
  await pdf.addTile(jpeg, top, size);
 }
 return pdf.finish();
}
