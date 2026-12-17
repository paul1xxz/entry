  /**
   * Phone companion (off by default): { enabled, port, devices: [{ id, name, hash, addedAt, lastSeen }] }.
   * Only a SHA-256 hash of each phone's key is kept.
   */
  getPhone() {
    const p = this.data.phone && typeof this.data.phone === 'object' && !Array.isArray(this.data.phone) ? this.data.phone : {};
    const devices = (Array.isArray(p.devices) ? p.devices : [])
      .filter((d) => d && typeof d.id === 'string' && /^[0-9a-f]{16}$/.test(d.id) && typeof d.hash === 'string' && /^[0-9a-f]{64}$/.test(d.hash))
      .slice(0, 10)
      .map((d) => ({ id: d.id, name: typeof d.name === 'string' ? d.name.slice(0, 40) : 'Phone', hash: d.hash, addedAt: Number.isFinite(d.addedAt) ? d.addedAt : null, lastSeen: Number.isFinite(d.lastSeen) ? d.lastSeen : null }));
    return { enabled: p.enabled === true, port: Number.isInteger(p.port) && p.port >= 1024 && p.port <= 65535 ? p.port : null, devices };
  }

  setPhone(next) {
    const cur = this.getPhone();
    const n = next && typeof next === 'object' && !Array.isArray(next) ? next : {};
    const out = {
      enabled: typeof n.enabled === 'boolean' ? n.enabled : cur.enabled,
      port: n.port === null || (Number.isInteger(n.port) && n.port >= 1024 && n.port <= 65535) ? n.port : cur.port,
      devices: Array.isArray(n.devices) ? n.devices : cur.devices,
    };
    this.data.phone = out;
    this.data.phone = this.getPhone();
    if (JSON.stringify(this.data.phone) !== JSON.stringify(cur)) this.write();
    return this.getPhone();
  }

