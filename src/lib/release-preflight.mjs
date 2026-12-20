import {hasExternalCssResource} from './static-asset-audit.mjs';
import {SITE_ORIGIN} from './site-origin.mjs';
/**
 * Fail-closed, read-only audit of build outputs and development release locks.
 * This is NOT remote access verification, legal approval or public launch clearance.
 */
// Match real HTML attribute names, not inert data-* attributes. Accept quoted
// and unquoted forms; browser-only runtime tests remain a separate release gate.
function attributeValue(tag,name) {
  const pattern=/\s([a-z][a-z0-9:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'`=<>]+))/gi;
  for(const match of tag.matchAll(pattern)){
    if(match[1].toLowerCase()===name) return match[2]??match[3]??match[4];
  }
  return null;
}
// HTML decodes character references in URL-bearing attributes before navigation
// or network requests. Reuse the same limited decoder for anchors and
// fetched resources so disguised external destinations do not pass preflight.
// A static regexp remains defense in depth; browser UAT is a separate gate.
function decodeHtmlUrlReferences(value) {
  if(typeof value!=='string') return '';
  return value.replace(/&(?:#(x[0-9a-f]+|[0-9]+);?|([a-z][a-z0-9]*);?)/gi,
    (full,numeric,named)=>{
      if(numeric){
        const hex=numeric[0].toLowerCase()==='x';
        const code=Number.parseInt(hex?numeric.slice(1):numeric,hex?16:10);
        return Number.isInteger(code)&&code>0&&code<=0x10ffff&&
          !(code>=0xd800&&code<=0xdfff)?String.fromCodePoint(code):'\uFFFD';
      }
      const namedReferences={amp:'&',colon:':',tab:'\t',newline:'\n',sol:'/'};
      return namedReferences[named.toLowerCase()]??full;
    });
}
function normalizedUrlAttribute(value) {
  return decodeHtmlUrlReferences(value).trim().replace(/[\u0000-\u0020\u007f]/g,'');
}
function isExternalOrExecutable(value) {
  if(typeof value!=='string') return false;
  const candidate=normalizedUrlAttribute(value);
  return /^(?:\/\/|[a-z][a-z0-9+.-]*:)/i.test(candidate);
}
function unsafeAnchorDestination(value) {
  if(typeof value!=='string') return false;
  const href=normalizedUrlAttribute(value);
  if(href.startsWith('//')) return true;
  const scheme=/^([a-z][a-z0-9+.-]*):/i.exec(href);
  return Boolean(scheme&&!['https','mailto'].includes(scheme[1].toLowerCase()));
}

const PRIVATE_UTILITY_ROUTES=new Set([
  'tools/private-uat-worksheet/index.html',
  'preview-build/index.html',
  'research/index.html'
]);
const NOINDEX_ERROR_ROUTES=new Set(['404.html']);

export function auditStaticRoutes(pages) {
  const violations=[];
  if (!Array.isArray(pages) || pages.length===0) return {checkedRoutes:0,violations:['No generated HTML routes found']};
  const seen=new Set();
  for (const page of pages) {
    const path=page?.path;
    if (typeof path!=='string' || !/^(?:[a-zA-Z0-9_.-]+\/)*[a-zA-Z0-9_.-]+[.]html$/.test(path) ||
        path.startsWith('../') || path.includes('/../')) {
      violations.push('Invalid route path: '+String(path));
      continue;
    }
    if (seen.has(path)) violations.push('Duplicate route: '+path);
    seen.add(path);
    if (typeof page.html!=='string') {
      violations.push(path+': missing rendered HTML');
      continue;
    }
    const html=page.html;
    const metaTags=html.match(/<meta\b[^>]*>/gi) || [];
    // Only the actual name/content attributes count. A data-name spoof or
    // token such as noindex-test must not satisfy the robots requirement.
    const robotsDirectives=metaTags
      .filter(tag=>String(attributeValue(tag,'name')??'').trim().toLowerCase()==='robots')
      .flatMap(tag=>String(attributeValue(tag,'content')??'')
        .split(',').map(value=>value.trim().toLowerCase()));
    if(PRIVATE_UTILITY_ROUTES.has(path) || NOINDEX_ERROR_ROUTES.has(path)) {
      const noindex=robotsDirectives.includes('noindex') && !robotsDirectives.includes('index');
      if(!noindex) violations.push(path+': missing or conflicting noindex meta robots directive');
    } else {
      const indexable=robotsDirectives.includes('index') && !robotsDirectives.includes('noindex');
      if(!indexable) violations.push(path+': missing or conflicting index meta robots directive');
    }
    if(!/<html\b[^>]*\blang\s*=\s*["']en["']/i.test(html))
      violations.push(path+': missing html lang="en"');
    if(!/<title\b[^>]*>[^<\s][^<]*<\/title>/i.test(html))
      violations.push(path+': missing nonempty document title');
    const scripts=html.match(/<script\b[^>]*>/gi)||[];
    if(scripts.some(tag=>isExternalOrExecutable(attributeValue(tag,'src'))))
      violations.push(path+': unexpected externally hosted script');
    const forms=html.match(/<form\b[^>]*>/gi)||[];
    if(forms.some(tag=>isExternalOrExecutable(attributeValue(tag,'action'))))
      violations.push(path+': unexpected external form action');
    const submitControls=html.match(/<(?:button|input)\b[^>]*>/gi)||[];
    if(submitControls.some(tag=>isExternalOrExecutable(attributeValue(tag,'formaction'))))
      violations.push(path+': unexpected external form submission override');
    // Browser resources can leak visitor metadata without JavaScript, e.g. a
    // tracking pixel, iframe, cross-site preload, or remote CSS font/image.
    // Treat all absolute/protocol-relative resource URLs as unreviewed.
    const resourceRules=[
      ['img',['src','srcset']],
      ['iframe',['src']],
      ['object',['data']],
      ['embed',['src']],
      ['source',['src','srcset']],
      ['audio',['src']],
      ['video',['src','poster']],
      ['track',['src']]
    ];
    const htmlTags=html.match(/<[a-z][a-z0-9-]*\b[^>]*>/gi)||[];
    for (const [type,attrs] of resourceRules) {
      const tags=htmlTags.filter(tag=>new RegExp('^<'+type+'\\b','i').test(tag));
      // srcdoc can contain HTML tags and '>' inside a quoted value. The
      // lightweight opening-tag scan may end before that quote closes, so
      // reject the attribute presence rather than requiring a parsed value.
      if(type==='iframe' && tags.some(tag=>/\ssrcdoc\s*=/i.test(tag)))
        violations.push(path+': inline iframe srcdoc forbidden');
      for (const tag of tags) {
        for (const attr of attrs) {
          const value=attributeValue(tag,attr);
          if (value===null) continue;
          if (attr==='srcdoc') {
            violations.push(path+': inline iframe srcdoc forbidden');
          } else if (attr==='srcset') {
            if(value.split(',').some(candidate=>isExternalOrExecutable(candidate.trim().split(/\s+/)[0])))
              violations.push(path+': external embedded resource ('+type+' '+attr+')');
          } else if(isExternalOrExecutable(value)) {
            violations.push(path+': external embedded resource ('+type+' '+attr+')');
          }
        }
      }
    }
    for (const tag of htmlTags.filter(tag=>/^<link\b/i.test(tag))) {
      const rel=String(attributeValue(tag,'rel')??'').trim().toLowerCase();
      const href=attributeValue(tag,'href');
      if(rel==='canonical' && typeof href==='string' && href.startsWith(SITE_ORIGIN+'/')) continue;
      if(isExternalOrExecutable(href))
        violations.push(path+': external linked resource');
    }
    for (const tag of htmlTags.filter(tag=>/^<a\b/i.test(tag))) {
      const href=attributeValue(tag,'href');
      if (unsafeAnchorDestination(href))
        violations.push(path+': unsafe anchor destination');
    }
    if(metaTags.some(tag=>String(attributeValue(tag,'http-equiv')).toLowerCase()==='refresh'))
      violations.push(path+': automatic meta refresh forbidden');
    const embeddedStyle=html.match(/<style\b[^>]*>[\s\S]*?<\/style>/gi)||[];
    const inlineStyle=htmlTags.map(tag=>attributeValue(tag,'style')).filter(value=>value!==null);
    // Decode HTML references in style attributes, then CSS escapes, before
    // checking inline CSS. Emitted stylesheet files are audited separately.
    const cssFragments=[...embeddedStyle,...inlineStyle.map(decodeHtmlUrlReferences)];
    if(cssFragments.some(hasExternalCssResource))
      violations.push(path+': external CSS resource');

  }
  return {checkedRoutes:pages.length,violations};
}
export function auditDeploymentConstraints({policy,headers,robots}={}) {
  const violations=[];
  const expected={policyVersion:1,monthlyBudgetINR:0,delegatedSpendINR:0,
    hostingCandidate:'cloudflare-workers',commercialHostingApproved:false,
    productionLaunchApproved:true,affiliateActivationApproved:false,
    paidServicesApproved:false};
  for (const [key,value] of Object.entries(expected)) {
    if (!policy || policy[key]!==value)
      violations.push('Restrictive policy mismatch: '+key);
  }
  const text=typeof headers==='string'?headers:'';
  const expectedScopes=[
    '/*',
    '/tools/private-uat-worksheet/*',
    '/preview-build/*',
    '/research/*'
  ];
  const headerScopes=text.split(/\r?\n/).map(line=>line.trim())
    .filter(line=>line.startsWith('/'));
  if(headerScopes.length!==expectedScopes.length ||
     expectedScopes.some((scope,idx)=>headerScopes[idx]!==scope))
    violations.push('Unsafe Netlify headers: unexpected or missing route scope');

  const blockFor=scope=>{
    const escaped=scope.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
    const m=text.match(new RegExp(`(?:^|\\r?\\n)${escaped}\\s*\\r?\\n((?:[ \\t]+[^\\r\\n]*\\r?\\n?)*)`));
    return m?.[1]||'';
  };
  const wildcard=blockFor('/*');
  for(const name of ['X-Content-Type-Options','X-Frame-Options','Referrer-Policy','Strict-Transport-Security']) {
    const count=wildcard.split(/\r?\n/)
      .filter(line=>line.trim().toLowerCase().startsWith(name.toLowerCase()+':')).length;
    if(count!==1) violations.push('Duplicate or missing wildcard header: '+name);
  }
  const wildcardRobotsCount=wildcard.split(/\r?\n/)
    .filter(line=>line.trim().toLowerCase().startsWith('x-robots-tag:')).length;
  if(wildcardRobotsCount!==0)
    violations.push('Unexpected wildcard X-Robots-Tag on public routes');
  const headerValue=(block,name)=>block.split(/\r?\n/).map(line=>line.trim())
    .find(line=>line.toLowerCase().startsWith(name.toLowerCase()+':'))
    ?.slice(name.length+1).trim()??'';
  if(headerValue(wildcard,'X-Content-Type-Options').toLowerCase()!=='nosniff')
    violations.push('Missing or malformed wildcard X-Content-Type-Options: nosniff');
  if(headerValue(wildcard,'X-Frame-Options').toUpperCase()!=='DENY')
    violations.push('Missing or malformed wildcard X-Frame-Options: DENY');
  const hstsValue=headerValue(wildcard,'Strict-Transport-Security');
  const hstsDirectives=hstsValue.split(';').map(part=>part.trim().toLowerCase()).filter(Boolean);
  if(!hstsDirectives.includes('max-age=31536000')||!hstsDirectives.includes('includesubdomains'))
    violations.push('Missing or malformed wildcard Strict-Transport-Security: max-age=31536000; includeSubDomains');

  for(const privateScope of expectedScopes.slice(1)) {
    const scopeBlock=blockFor(privateScope);
    const robotsCount=scopeBlock.split(/\r?\n/)
      .filter(line=>line.trim().toLowerCase().startsWith('x-robots-tag:')).length;
    if(robotsCount!==1) {
      violations.push('Missing or duplicate private X-Robots-Tag on '+privateScope);
      continue;
    }
    const robotsDirectives=headerValue(scopeBlock,'X-Robots-Tag')
      .split(',').map(value=>value.trim().toLowerCase());
    const allowedRobots=new Set(['noindex','nofollow','noarchive']);
    if(!robotsDirectives.includes('noindex')||
       robotsDirectives.some(value=>!allowedRobots.has(value))||
       new Set(robotsDirectives).size!==robotsDirectives.length)
      violations.push('Missing or malformed private X-Robots-Tag: noindex on '+privateScope);
  }

  // Browser enforcement on Cloudflare Workers: a single restrictive wildcard CSP.
  // This protects scripts and passive connections that evade static HTML scans.
  const expectedCsp={
  "default-src": [
    "'none'"
  ],
  "script-src": [
    "'self'",
    "https://static.cloudflareinsights.com"
  ],
  "style-src": [
    "'self'",
    "'unsafe-inline'"
  ],
  "img-src": [
    "'self'",
    "data:"
  ],
  "font-src": [
    "'self'"
  ],
  "connect-src": [
    "'self'",
    "https://cloudflareinsights.com"
  ],
  "form-action": [
    "'self'"
  ],
  "frame-ancestors": [
    "'none'"
  ],
  "frame-src": [
    "'none'"
  ],
  "object-src": [
    "'none'"
  ],
  "base-uri": [
    "'self'"
  ],
  "worker-src": [
    "'none'"
  ],
  "media-src": [
    "'self'"
  ],
  "manifest-src": [
    "'self'"
  ],
  "upgrade-insecure-requests": []
};
  const policies=[...wildcard.matchAll(/^\s*Content-Security-Policy:\s*(.+)$/gmi)].map(match=>match[1].trim());
  if(policies.length!==1) {
    violations.push('Content-Security-Policy must appear exactly once in wildcard headers');
  } else {
    const declared=new Map();
    for(const part of policies[0].split(';').map(x=>x.trim()).filter(Boolean)) {
      const [name,...tokens]=part.split(/\s+/);
      if(!Object.hasOwn(expectedCsp,name)||declared.has(name)) {
        violations.push('Content-Security-Policy unexpected or duplicated directive: '+name);
      } else {
        declared.set(name,tokens);
      }
    }
    for(const [name,required] of Object.entries(expectedCsp)){
      const values=declared.get(name);
      if(!values||values.length!==required.length||
          values.slice().sort().join(' ')!==required.slice().sort().join(' ')){
        violations.push('Content-Security-Policy invalid directive: '+name);
      }
    }
  }
  const robotsText=typeof robots==='string'?robots:'';
  const robotsRules=robotsText.split(/\r?\n/).map(line=>line.trim())
    .filter(line=>line.length>0 && !line.startsWith('#'));
  const escapedOrigin=SITE_ORIGIN.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  const expectedRobotsRules=[
    /^User-agent:\s*\*$/i,
    /^Allow:\s*\/$/i,
    /^Disallow:\s*\/tools\/private-uat-worksheet\/$/i,
    /^Disallow:\s*\/preview-build\/$/i,
    /^Disallow:\s*\/research\/$/i,
    new RegExp(`^Sitemap:\\s*${escapedOrigin}\\/sitemap\\.xml$`,'i')
  ];
  if(robotsRules.length!==expectedRobotsRules.length ||
     expectedRobotsRules.some((pattern,idx)=>!pattern.test(robotsRules[idx])))
    violations.push('Unsafe robots.txt: unexpected or conflicting crawl directives');
  return {violations};
}
