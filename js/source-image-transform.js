// SPDX-License-Identifier: MIT
// Canonical source-image geometry: affine maps immutable decoded source pixels
// into a source-relative output plane. Crop is axis-aligned in that plane.
// View scaling/offset is UI only; never persist the CSS-space Cropper matrix.
const finite=Number.isFinite,round=(n)=>(Math.round(n*1e9)/1e9)||0;
export function identityImageTransform(w,h){
    return {version:1,sourcePixels:[w,h],matrix:[1,0,0,1,0,0],crop:{x:0,y:0,width:w,height:h}};
}
export function validateImageTransform(r,w,h){
    if(!r||r.version!==1||!Array.isArray(r.sourcePixels)||r.sourcePixels[0]!==w||r.sourcePixels[1]!==h)throw Error('Source image dimensions changed');
    const m=r.matrix,c=r.crop;
    if(!Array.isArray(m)||m.length!==6||!m.every(finite)||!c||![c.x,c.y,c.width,c.height].every(finite))throw Error('Invalid image transform');
    const det=m[0]*m[3]-m[1]*m[2],sx=Math.hypot(m[0],m[1]),sy=Math.hypot(m[2],m[3]);
    if(Math.abs(det)<1e-6||sx<.05||sy<.05||sx>8||sy>8||Math.abs(m[4])>8*w||Math.abs(m[5])>8*h)throw Error('Image scale or movement outside supported bounds');
    if(c.width<1||c.height<1||c.width>8192||c.height>8192||Math.abs(c.x)>8*w||Math.abs(c.y)>8*h)throw Error('Crop must be 1–8192 px in each dimension');
    return {version:1,sourcePixels:[w,h],matrix:m.map(round),crop:{x:round(c.x),y:round(c.y),width:round(c.width),height:round(c.height)}};
}
export function isIdentityImageTransform(r,w,h){
    if(!r)return true; try{return JSON.stringify(validateImageTransform(r,w,h))===JSON.stringify(identityImageTransform(w,h))}catch{return false}
}
export function sourceViewBasis(w,h,pw,ph,vw,vh){
    const scale=Math.min(vw/w,vh/h);
    if(![w,h,pw,ph,vw,vh,scale].every(n=>finite(n)&&n>0))throw Error('Invalid source preview dimensions');
    return {w,h,pw,ph,scale,dx:pw/w,dy:ph/h,offsetX:(vw-w*scale)/2,offsetY:(vh-h*scale)/2};
}
export function viewToSource(matrix,crop,b){
    const [a,c,d,e,tx,ty]=matrix,ox=b.pw/2,oy=b.ph/2,s=b.scale;
    return validateImageTransform({version:1,sourcePixels:[b.w,b.h],matrix:[a*b.dx/s,c*b.dx/s,d*b.dy/s,e*b.dy/s,(ox+tx-a*ox-d*oy-b.offsetX)/s,(oy+ty-c*ox-e*oy-b.offsetY)/s],crop:{x:(crop.x-b.offsetX)/s,y:(crop.y-b.offsetY)/s,width:crop.width/s,height:crop.height/s}},b.w,b.h);
}
export function sourceToView(recipe,b){
    const r=validateImageTransform(recipe,b.w,b.h),[a,c,d,e,tx,ty]=r.matrix,s=b.scale,ox=b.pw/2,oy=b.ph/2;
    const A=a*s/b.dx,C=c*s/b.dx,D=d*s/b.dy,E=e*s/b.dy;
    return {matrix:[A,C,D,E,tx*s+b.offsetX-ox+A*ox+D*oy,ty*s+b.offsetY-oy+C*ox+E*oy],crop:{x:r.crop.x*s+b.offsetX,y:r.crop.y*s+b.offsetY,width:r.crop.width*s,height:r.crop.height*s}};
}
export function imageTransformPixels(master,recipe,targetPx){
    const r=validateImageTransform(recipe,master.width,master.height),c=r.crop,t=targetPx/Math.max(c.width,c.height);
    if(!finite(targetPx)||targetPx<1||targetPx>2048)throw Error('Output image exceeds 2048 px');
    const out=document.createElement('canvas');out.width=Math.max(1,Math.round(c.width*t));out.height=Math.max(1,Math.round(c.height*t));
    const ctx=out.getContext('2d'),[a,b,d,e,tx,ty]=r.matrix,sx=out.width/c.width,sy=out.height/c.height;
    // One direct raster pass from the immutable original, no intermediate resize.
    ctx.setTransform(sx*a,sy*b,sx*d,sy*e,sx*(tx-c.x),sy*(ty-c.y));
    ctx.drawImage(master,0,0);
    return ctx.getImageData(0,0,out.width,out.height);
}
