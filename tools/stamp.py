#!/usr/bin/env python3
"""Run before every commit: stamps file hashes into index.html and sw.js so phones
always load matching CSS/JS and pick up new releases."""
import hashlib, re, pathlib
root = pathlib.Path(__file__).resolve().parent.parent
h = lambda p: hashlib.sha1((root / p).read_bytes()).hexdigest()[:10]
css, js, ms, pf, pt, ac, ml = h('purgo.css'), h('purgo.js'), h('measure.js'), h('portfolio.js'), h('portal.js'), h('accounts.js'), h('mail.js')
jb = h('jobs.js')
iv = h('invoices.js')
rm = h('reminders.js')
hm = h('home.js')
td = h('today.js')
gr = h('growth.js')
lt = h('letters.js')
wb = h('website.js')
idx = root / 'index.html'
s = idx.read_text()
s = re.sub(r'purgo\.css(\?v=[0-9a-f]+)?', f'purgo.css?v={css}', s)
s = re.sub(r'purgo\.js(\?v=[0-9a-f]+)?', f'purgo.js?v={js}', s)
s = re.sub(r'measure\.js(\?v=[0-9a-f]+)?', f'measure.js?v={ms}', s)
s = re.sub(r'portfolio\.js(\?v=[0-9a-f]+)?', f'portfolio.js?v={pf}', s)
s = re.sub(r'mail\.js(\?v=[0-9a-f]+)?', f'mail.js?v={ml}', s)
s = re.sub(r'accounts\.js(\?v=[0-9a-f]+)?', f'accounts.js?v={ac}', s)
s = re.sub(r'jobs\.js(\?v=[0-9a-f]+)?', f'jobs.js?v={jb}', s)
s = re.sub(r'portal\.js(\?v=[0-9a-f]+)?', f'portal.js?v={pt}', s)
s = re.sub(r'invoices\.js(\?v=[0-9a-f]+)?', f'invoices.js?v={iv}', s)
s = re.sub(r'reminders\.js(\?v=[0-9a-f]+)?', f'reminders.js?v={rm}', s)
s = re.sub(r'home\.js(\?v=[0-9a-f]+)?', f'home.js?v={hm}', s)
s = re.sub(r'today\.js(\?v=[0-9a-f]+)?', f'today.js?v={td}', s)
s = re.sub(r'growth\.js(\?v=[0-9a-f]+)?', f'growth.js?v={gr}', s)
s = re.sub(r'letters\.js(\?v=[0-9a-f]+)?', f'letters.js?v={lt}', s)
s = re.sub(r'website\.js(\?v=[0-9a-f]+)?', f'website.js?v={wb}', s)
idx.write_text(s)
version = hashlib.sha1((css + js + ms + pf + pt + ac + ml + jb + iv + rm + hm + td + gr + lt + wb + h('index.html') + h('config.js')).encode()).hexdigest()[:10]
tpl = (root / 'tools/sw.template.js').read_text()
(root / 'sw.js').write_text(tpl.replace('__VERSION__', version).replace('__CSS__', css).replace('__JS__', js).replace('__MS__', ms).replace('__PF__', pf).replace('__PT__', pt).replace('__AC__', ac).replace('__ML__', ml).replace('__JB__', jb).replace('__IV__', iv).replace('__RM__', rm).replace('__HM__', hm).replace('__TD__', td).replace('__GR__', gr).replace('__LT__', lt).replace('__WB__', wb))
print('css', css, 'js', js, 'sw', version)
