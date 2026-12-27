import { Box3, Vector3 } from 'three';
import type { Obj } from './store';
import { objMatrix } from './tree';

function bounds(objects: Obj[]): Box3 {
  const box = new Box3();
  for (const o of objects) {
    const mat = objMatrix(o);
    for (const v of o.mesh.verts) box.expandByPoint(new Vector3(...v).applyMatrix4(mat));
  }
  return box;
}

/** 모델은 대개 저마다 원점에 있어 한꺼번에 열면 겹친다. 첫 모델은 그대로 두고 나머지를 네모꼴로 늘어놓는다. 높이는 그대로다 */
export function spread(models: Obj[][]): Obj[] {
  const boxes = models.map(bounds);
  const sizes = boxes.map((b) => b.getSize(new Vector3()));
  const gap = Math.max(...sizes.map((s) => Math.max(s.x, s.z))) * 0.2;
  const perRow = Math.ceil(Math.sqrt(models.length));
  let [x, z, depth] = [boxes[0].min.x, boxes[0].max.z, 0];
  return models.flatMap((objects, i) => {
    if (i && i % perRow === 0) [x, z, depth] = [boxes[0].min.x, z - depth - gap, 0];
    const [dx, dz] = [x - boxes[i].min.x, z - boxes[i].max.z];
    x += sizes[i].x + gap;
    depth = Math.max(depth, sizes[i].z);
    return objects.map((o) => ({ ...o, pos: [o.pos[0] + dx, o.pos[1], o.pos[2] + dz] }) as Obj);
  });
}
