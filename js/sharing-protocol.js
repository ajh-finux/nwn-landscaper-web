// Capability selection for a pinned engine and the older host-canvas backend.
export async function sharingProtocol(api) {
    try {
        const me = await api('/api/me');
        if (!me.ok) return 'unavailable';
        const body = await me.json();
        if (body.sharing_protocol === 'native-area-v1') return 'native';
        if (body.sharing_protocol != null) return 'unavailable';
        const legacy = await api('/api/canvas/sessions');
        if (legacy.ok && Array.isArray((await legacy.json()).sessions)) return 'legacy';
    } catch { /* no validated transport */ }
    return 'unavailable';
}

// Only own, authorized area names from the engine are queried. Team invitations continue through File → Open → Shared with me.
export async function activeAreas(api) {
    const response = await api('/api/areas', {own: true});
    if (!response.ok) throw new Error(`Area list returned ${response.status}`);
    const rows = (await response.json()).areas ?? [];
    const found = []; let incomplete = false;
    for (let i = 0; i < rows.length; i += 8) {
        await Promise.all(rows.slice(i,i+8).map(async row => {
            try {
                const status = await api(`/api/session?area=${encodeURIComponent(row.name)}`, {own: true});
                if (!status.ok) { incomplete = true; return; }
                const data = await status.json();
                if (data.active && typeof data.session === 'string' && data.session) found.push({name: row.name, session: data.session, people: data.participants?.length ?? 0});
            } catch { incomplete = true; }
        }));
    }
    return { rows: found.sort((a,b) => a.name.localeCompare(b.name)), incomplete };
}
