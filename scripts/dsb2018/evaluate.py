# Record of the script as run: it needs local paths and a bench.py that defines f1 (F1 at IoU 0.5).
import os
import glob
import numpy as np
import tifffile
import torch
import itertools
src=open('train.py').read()
from bionuclei.inference import _load_model,_normalise,_predict_logits  # noqa: E402
from bionuclei.decode import seeded_instances  # noqa: E402
from bionuclei.metrics import aji_score,dice_coefficient  # noqa: E402
exec('def f1'+open('bench.py').read().split('def f1')[1].split('def classical')[0])  # noqa: S102  (f1 comes from a local bench.py that is not in the repo)
torch.set_num_threads(1)
m=_load_model('ft.pt')
def probs(f):
    x=_normalise(tifffile.imread(f)); P=0
    for k in range(4):
        for fl in (0,1):
            y=np.rot90(x,k); y=y[:,::-1] if fl else y
            o=_predict_logits(m,torch.from_numpy(y.copy())[None,None]).softmax(1)[0].numpy()
            if fl:o=o[:,:,::-1]
            P=P+np.rot90(o,-k,axes=(1,2))
    return P/8
def dec(P,bw,h): return seeded_instances((P*np.array([1,1,bw])[:,None,None]).argmax(0),h)
files=sorted(glob.glob('d/dsb2018/train/images/*.tif')); perm=np.random.default_rng(1).permutation(len(files))
val=[files[i] for i in perm[:47]]; test=sorted(glob.glob('d/dsb2018/test/images/*.tif'))
T=lambda f:tifffile.imread(f.replace('images','masks')).astype(np.int64)
import time  # noqa: E402
os.makedirs('pp',exist_ok=True); t0=time.time()
for f in val+test:
    o='pp/'+('v_' if f in val else 't_')+os.path.basename(f)+'.npy'
    if os.path.exists(o): continue
    if time.time()-t0>230: print('partial',len(os.listdir('pp'))); raise SystemExit
    np.save(o,probs(f).astype(np.float16))
V=[(np.load('pp/v_'+os.path.basename(f)+'.npy'),T(f)) for f in val]
grid={(bw,h):np.mean([aji_score(dec(P,bw,h),t) for P,t in V]) for bw,h in itertools.product([0.5,1,2],[0.05,0.1,0.2])}
bw,h=max(grid,key=grid.get); print('chosen',bw,h,'val AJI',round(grid[bw,h],3))
R=[]
for f in test:
    p=dec(np.load('pp/t_'+os.path.basename(f)+'.npy'),bw,h).astype(np.int64); t=T(f); R.append((dice_coefficient(p>0,t>0),aji_score(p,t),f1(p,t)))  # noqa: F821
R=np.array(R); print('new test Dice AJI F1',R.mean(0).round(4))
S=[]
for f in test:
    p=np.load('p/sd/'+f.split('/')[-1]+'.npy').astype(np.int64); t=T(f); S.append((dice_coefficient(p>0,t>0),aji_score(p,t),f1(p,t)))  # noqa: F821
S=np.array(S); print('stardist',S.mean(0).round(4))
idx=np.random.default_rng(0).integers(0,50,(10000,50))
for i,n in enumerate(['Dice','AJI','F1']):
    d=R[:,i]-S[:,i]; print(n,'new-sd',d.mean().round(4),np.percentile(d[idx].mean(1),[2.5,97.5]).round(4),'wins',(d>0).sum(),'losses',(d<0).sum())
