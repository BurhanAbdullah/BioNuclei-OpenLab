import glob
import os
import time
import math
import numpy as np
import tifffile
import torch
import torch.nn.functional as F
from skimage.segmentation import find_boundaries
from bionuclei.inference import _load_model,_normalise
torch.manual_seed(0); torch.set_num_threads(1)
files=sorted(glob.glob('d/dsb2018/train/images/*.tif')); perm=np.random.default_rng(1).permutation(len(files))
val=[files[i] for i in perm[:47]]; tr=[files[i] for i in perm[47:]]
data=[]
for f in tr:
    x=_normalise(tifffile.imread(f)); m=tifffile.imread(f.replace('images','masks')).astype(np.int32)
    t=(m>0).astype(np.uint8); t[find_boundaries(m,mode='inner')]=2; data.append((x,t))
def sample(rng,S=128):
    x,t=data[rng.integers(len(data))]
    s=int(S*math.exp(rng.uniform(-0.45,0.45)))
    h,w=x.shape; x=np.pad(x,((0,max(0,s-h)),(0,max(0,s-w))),'reflect'); t=np.pad(t,((0,max(0,s-h)),(0,max(0,s-w))),'reflect')
    a=rng.integers(x.shape[0]-s+1); b=rng.integers(x.shape[1]-s+1); x=x[a:a+s,b:b+s]; t=t[a:a+s,b:b+s]
    k=rng.integers(4); x=np.rot90(x,k); t=np.rot90(t,k)
    if rng.random()<.5: x=x[:,::-1]; t=t[:,::-1]
    x=np.clip(x,0,1)**math.exp(rng.uniform(-.5,.5))*rng.uniform(.6,1.3)+rng.uniform(-.05,.1)+rng.normal(0,rng.uniform(0,.04),x.shape)
    x=torch.from_numpy(np.clip(x,0,1).astype(np.float32).copy())[None,None]; t=torch.from_numpy(t.copy()).float()[None,None]
    return F.interpolate(x,(S,S),mode='bilinear',align_corners=False)[0],F.interpolate(t,(S,S),mode='nearest')[0,0].long()
m=_load_model('e4/outputs/e4_domain_robust/last.pt')
m=m.__class__(1,3,m.enc1.parameters().__next__().shape[0]) if False else m
state={k:v.clone() for k,v in m.state_dict().items()}; base=state['enc1.'+[k for k in state if k.startswith('enc1.')][0][5:]].shape[0]
BoundaryUNet=type(_load_model("e4/outputs/e4_domain_robust/last.pt"))
m=BoundaryUNet(1,3,base); m.load_state_dict(state)
opt=torch.optim.AdamW(m.parameters(),lr=6e-4,weight_decay=1e-4); step=0; TOTAL=2500
if os.path.exists('ft.pt'):
    s=torch.load('ft.pt',weights_only=False); m.load_state_dict(s['model']); opt.load_state_dict(s['opt']); step=s['step']
rng=np.random.default_rng(100+step); t0=time.time(); m.train(); W=torch.tensor([1.,1.,2.5])
while time.time()-t0<265 and step<TOTAL:
    for g in opt.param_groups: g['lr']=6e-4*min(1,(step+1)/100)*0.5*(1+math.cos(math.pi*step/TOTAL))+1e-6
    xs,ts=zip(*[sample(rng) for _ in range(8)]); x=torch.stack(xs); t=torch.stack(ts)
    o=m(x); p=o.softmax(1); oh=F.one_hot(t,3).permute(0,3,1,2).float()
    dice=1-((2*(p*oh).sum((0,2,3))+1)/((p+oh).sum((0,2,3))+1))[1:].mean()
    loss=F.cross_entropy(o,t,W)+dice; opt.zero_grad(); loss.backward(); opt.step(); step+=1
torch.save({'model':m.state_dict(),'opt':opt.state_dict(),'step':step,'config':{'model':{'base_channels':base}}},'ft.pt')
print('step',step,'loss',round(loss.item(),3),'base',base)
