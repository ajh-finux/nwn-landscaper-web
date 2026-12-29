// Display-only scale selection for north-up GIS sample-cell rasters.
// No resampling, no data mutation; one physical-metre range for the aperture.
const finite=Number.isFinite;
const validBounds=b=>b && [b.west,b.east,b.south,b.north].every(finite) && b.west<b.east && b.south<b.north;
const validRange=r=>r && finite(r.min)&&finite(r.max)&&r.min<=r.max;
const clip=(a,b)=>({west:Math.max(a.west,b.west),east:Math.min(a.east,b.east),south:Math.max(a.south,b.south),north:Math.min(a.north,b.north)});
const indices=(lo,hi,origin,spacing,count)=>{
    // Exact positive-area intersection with the half-open raster sample cells,
    // identical footprint convention to procedural-viewer gridBounds().
    const start=Math.max(0,Math.floor((lo-origin)/spacing+0.5));
    const end=Math.min(count,Math.ceil((hi-origin)/spacing+0.5));
    return [start,end];
};
export function apertureRange(tiles,visible) {
    if(!validBounds(visible))throw new RangeError('Invalid display aperture');
    let min=Infinity,max=-Infinity,sampleCount=0,tileCount=0;
    let minSpacing=Infinity,maxSpacing=0,approximate=false;
    for(const tile of tiles){
        const g=tile.elevation,p=tile.placement;
        if(!g || !p || !finite(p.z))continue;
        if(!validBounds(tile.bounds)||!finite(p.x)||!finite(p.y)||(p.rotation??0)!==0)
            throw new RangeError('Unsupported tile placement');
        const b=clip(tile.bounds,visible);if(!validBounds(b))continue;
        if(!Number.isSafeInteger(g.width)||g.width<1||!Number.isSafeInteger(g.height)||g.height<1||
           !finite(g.spacing)||g.spacing<=0||!Array.isArray(g.origin)||g.origin.length!==2||!g.origin.every(finite)||
           g.values?.length!==g.width*g.height)throw new RangeError('Invalid elevation grid');
        const [i0,i1]=indices(b.west,b.east,g.origin[0]+p.x,g.spacing,g.width);
        const [j0,j1]=indices(b.south,b.north,g.origin[1]+p.y,g.spacing,g.height);
        const before=sampleCount;
        for(let j=j0;j<j1;j++)for(let i=i0;i<i1;i++){
            const v=g.values[j*g.width+i];
            if(!finite(v))continue; // null, NaN, infinity are never zero
            const z=v+p.z;if(!finite(z))continue;
            min=Math.min(min,z);max=Math.max(max,z);sampleCount++;
        }
        if(sampleCount!==before){
            tileCount++;minSpacing=Math.min(minSpacing,g.spacing);maxSpacing=Math.max(maxSpacing,g.spacing);
            approximate ||= tile.approximate===true;
        }
    }
    const range=sampleCount?{min,max}:null;
    return {range,sampleCount,tileCount,spacing:sampleCount?{min:minSpacing,max:maxSpacing}:null,approximate};
}
export function selectElevationScale(mode='aperture',aperture,globalRange,lockedRange){
    const source=mode==='aperture'?aperture?.range:mode==='global'?globalRange:mode==='locked'?lockedRange:undefined;
    if(!['aperture','global','locked'].includes(mode))throw new RangeError('Unknown elevation scale mode');
    if(source!=null&&!validRange(source))throw new RangeError('Invalid physical elevation range');
    if(mode==='locked'&&source==null)throw new RangeError('Lock an actual valid range first');
    return {mode,range:source?{min:source.min,max:source.max}:null,visibleSamples:aperture?.sampleCount??0,
        visibleTiles:aperture?.tileCount??0,spacing:aperture?.spacing??null,approximate:aperture?.approximate??false,
        label:mode==='aperture'?'Aperture · shared physical metres':mode==='global'?'Global · shared physical metres':'Locked · shared physical metres',
        clipping:mode==='locked'?'Outside range uses end colours':null};
}
