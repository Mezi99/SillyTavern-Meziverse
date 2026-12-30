// Local movement relative to camera heading. Aliases share a single axis.
export function displacement(held, yaw, dt) {
    const forward = Number(held.has('KeyW') || held.has('ArrowUp'))
        - Number(held.has('KeyS') || held.has('ArrowDown'));
    const right = held.has('KeyD') - held.has('KeyA');
    const speed = held.has('Shift') ? 10 : 2.6;
    const stride = dt * speed / Math.max(1, Math.hypot(forward, right));
    return {
        dx: (right * Math.cos(yaw) - forward * Math.sin(yaw)) * stride,
        dz: (-forward * Math.cos(yaw) - right * Math.sin(yaw)) * stride,
    };
}
