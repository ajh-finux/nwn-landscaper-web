// SPDX-License-Identifier: MIT
// NWN ARE V3.2, little endian. Keep the source bytes untouched.
export function nativeInterior(buffer) {
    const data = new DataView(buffer);
    const decoder = new TextDecoder();
    const str = (offset, size) => decoder.decode(new Uint8Array(buffer, offset, size)).replace(/\0+$/, '');
    const u32 = offset => data.getUint32(offset,true);
    if (buffer.byteLength < 56 || str(0,8) !== 'ARE V3.2') throw Error('Choose an NWN ARE V3.2 file.');
    const table = (index, stride) => {
        const offset = u32(8+index*8), count = u32(12+index*8);
        if (offset+count*stride > buffer.byteLength) throw Error('Incomplete ARE table.');
        return (i, length=1) => {
            if (!Number.isInteger(i) || i<0 || i+length>count) throw Error('Invalid ARE reference.');
            return offset+i*stride;
        };
    };
    const structs=table(0,12), fields=table(1,12), labels=table(2,16);
    const payload=table(3,1), indices=table(4,1), lists=table(5,1);
    function row(id) {
        const base=structs(id), first=u32(base+4), count=u32(base+8), result=new Map();
        if (count>1024) throw Error('Too many fields in ARE record.');
        for (let j=0;j<count;j++) {
            const f=fields(count===1 ? first : u32(indices(first+j*4,4)));
            result.set(str(labels(u32(f+4)),16),[u32(f),u32(f+8)]);
        }
        return result;
    }
    function value(row,key,type) {
        const field=row.get(key);
        if (field?.[0]!==type) throw Error('Missing or invalid '+key+'.');
        return field[1];
    }
    function resource(row,key) {
        const offset=value(row,key,11), length=data.getUint8(payload(offset));
        return str(payload(offset+1,length),length);
    }
    const area=row(0);
    if (!(value(area,'Flags',4)&1)) throw Error('This area is marked exterior.');
    const width=value(area,'Width',5), height=value(area,'Height',5);
    const offset=value(area,'Tile_List',15), n=u32(lists(offset,4));
    if (!width || !height || width>64 || height>64 || n!==width*height) throw Error('Invalid interior tile dimensions.');
    const tiles=Array.from({length:n},(_,i)=>{
        const tile=row(u32(lists(offset+4+i*4,4)));
        const orientation=value(tile,'Tile_Orientation',5);
        if (orientation>3) throw Error('Invalid tile orientation.');
        return {id:value(tile,'Tile_ID',5), height:value(tile,'Tile_Height',5)|0, orientation};
    });
    return {name:resource(area,'ResRef'),tileset:resource(area,'Tileset'),width,height,tiles};
}

export function nativePlan(area) {
    const grid=document.createElement('div');
    grid.className='architect-tile-grid';
    grid.style.gridTemplateColumns='repeat('+area.width+', minmax(3.2rem, 1fr))';
    grid.setAttribute('aria-label','Native tiles, north up');
    for (let y=area.height-1;y>=0;y--) for (let x=0;x<area.width;x++) {
        const tile=area.tiles[y*area.width+x];
        const cell=document.createElement('span');
        cell.textContent=tile.id+' / '+tile.orientation;
        cell.title='('+x+', '+y+') · Tile '+tile.id+' · Orientation '+tile.orientation+' · Height '+tile.height;
        cell.style.backgroundColor='hsl('+((tile.id*47)%360)+' 20% 24%)';
        grid.append(cell);
    }
    return grid;
}

/** Fit the native walkable XY projection, keeping original tile coordinates unchanged. */
export function nativeFootprint(area, plan) {
    if (plan?.id!==area.name || plan.areSha256!==area.source?.areSha256 || !Array.isArray(plan.triangles) ||
        !plan.triangles.length || plan.triangles.length>100000)
        throw Error('The saved walkmesh does not match this area.');
    const tag=name=>document.createElementNS('http://www.w3.org/2000/svg',name);
    const svg=tag('svg'), path=tag('path');
    let x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity;
    const contours=[];
    for (const t of plan.triangles) {
        if (!Array.isArray(t) || t.length!==6 || !t.every(Number.isFinite)) throw Error('Invalid walkmesh triangle.');
        const [ax,ay,bx,by,cx,cy]=t;
        const a=-ay,b=-by,c=-cy;
        x0=Math.min(x0,ax,bx,cx); x1=Math.max(x1,ax,bx,cx);
        y0=Math.min(y0,a,b,c); y1=Math.max(y1,a,b,c);
        contours.push(`M${ax} ${a}L${bx} ${b} ${cx} ${c}Z`);
    }
    if (!(x1>x0 && y1>y0)) throw Error('Empty walkmesh footprint.');
    svg.classList.add('architect-native-footprint');
    svg.setAttribute('viewBox',`${x0-2} ${y0-2} ${x1-x0+4} ${y1-y0+4}`);
    svg.setAttribute('role','img');
    svg.setAttribute('aria-label','Native walkable floor plan, north up');
    path.setAttribute('d',contours.join(''));
    svg.append(path);
    return svg;
}
