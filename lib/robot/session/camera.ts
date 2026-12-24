// The robot's camera: draws the site in 3D with three.js, without a screen of its own,
// and returns a JPEG. Everything in the picture is made in code, except the 3D models that
// the activity names.
// Loaded with the first picture (session.ts), since three.js is large.
//
// Map coordinates are metres with x right and y up; in the scene the height is y, so map
// y is -z. Only walls, boxes, cylinders, models and billboards are obstacles in the physics
// (core/robot.ts); rocks stand outside the walls and pebbles are flat, so that no picture shows a wrong obstacle.

import {
  ACESFilmicToneMapping,
  AdditiveBlending,
  BackSide,
  Box3,
  BoxGeometry,
  BufferGeometry,
  CanvasTexture,
  Color,
  type ColorRepresentation,
  CylinderGeometry,
  DirectionalLight,
  DodecahedronGeometry,
  Float32BufferAttribute,
  FogExp2,
  Group,
  InstancedMesh,
  MathUtils,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  type Object3D,
  PCFShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  PMREMGenerator,
  Points,
  PointsMaterial,
  Quaternion,
  RepeatWrapping,
  Scene,
  SphereGeometry,
  SpotLight,
  SRGBColorSpace,
  Vector3,
  WebGLRenderer,
} from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { Sky } from "three/addons/objects/Sky.js";
import { CAMERA_DEGREES, LIGHT_DEGREES, WALL_HEIGHT } from "@/robot-package/src/core/robot";
import { type Body, boxBody, type Model } from "@/robot-package/src/world";
import {
  BASE_HALF_SIZE,
  type Billboard,
  type Point,
  type RobotPublic,
  type World,
} from "../activity/schema";

const WIDTH = 768;
const HEIGHT = 480;
const JPEG_QUALITY = 0.8;
const CAMERA_HEIGHT = 0.6;
const BOX_HEIGHT = 1.9;
/** A mission waits this long for the 3D models, then plain obstacles stand there. */
const MODEL_TIMEOUT_MS = 20_000;
const SUN = new Vector3().setFromSphericalCoords(1, MathUtils.degToRad(62), MathUtils.degToRad(35));
const HAZE = "#d8c6ab";
/** Where the moon stands: behind the site, low enough to be in a picture. */
const MOON = new Vector3().setFromSphericalCoords(
  1,
  MathUtils.degToRad(74),
  MathUtils.degToRad(155),
);
/** How bright each of the two lamps is. */
const LAMP = 42;
const NIGHT_HAZE = "#0a1020";
const CONTAINER_COLOURS = ["#b4532a", "#2f5f86", "#5c7a3a", "#a8872b", "#7a3b4f"];

/** Random numbers that are the same on every visit, so the site always looks the same. */
function seeded(seed: number) {
  let state = seed;
  return () => {
    state = (state * 16807) % 2147483647;
    return state / 2147483647;
  };
}

function canvasTexture(size: number, draw: (c: CanvasRenderingContext2D) => void, colour = true) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const context = canvas.getContext("2d");
  if (context) draw(context);
  const texture = new CanvasTexture(canvas);
  if (colour) texture.colorSpace = SRGBColorSpace;
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.anisotropy = 8;
  return texture;
}

/** Soft spots that go on over the edges, so the texture can be repeated. */
function spots(
  c: CanvasRenderingContext2D,
  random: () => number,
  {
    count,
    radius,
    light,
    dark,
    alpha,
  }: Record<"count" | "radius" | "alpha", number> & {
    light: string;
    dark: string;
  },
) {
  const { width } = c.canvas;
  c.globalAlpha = alpha;
  for (let i = 0; i < count; i++) {
    const [x, y] = [random() * width, random() * width];
    const r = radius * (0.3 + random());
    c.fillStyle = random() > 0.5 ? light : dark;
    for (const dx of [-width, 0, width]) {
      for (const dy of [-width, 0, width]) {
        if (x + dx < -r || x + dx > width + r || y + dy < -r || y + dy > width + r) continue;
        c.beginPath();
        c.ellipse(x + dx, y + dy, r, r * 0.7, 0, 0, 7);
        c.fill();
      }
    }
  }
  c.globalAlpha = 1;
}

const sand = (random: () => number, base: string, light: string, dark: string) =>
  canvasTexture(1024, (c) => {
    c.fillStyle = base;
    c.fillRect(0, 0, 1024, 1024);
    spots(c, random, { count: 260, radius: 90, light, dark, alpha: 0.05 });
    spots(c, random, { count: 2600, radius: 9, light, dark, alpha: 0.1 });
    spots(c, random, { count: 16000, radius: 1.8, light, dark, alpha: 0.35 });
  });

/** A dark sky with stars, a milky way and the moon. */
function nightSky() {
  const random = seeded(23);
  // A scene of its own, because the light from the sky is made from it, too.
  const sky = new Scene();
  const dome = canvasTexture(512, (c) => {
    const down = c.createLinearGradient(0, 0, 0, 512);
    down.addColorStop(0, "#03050d");
    down.addColorStop(0.36, "#0a1228");
    down.addColorStop(0.5, "#2a3554");
    down.addColorStop(1, "#0a1020");
    c.fillStyle = down;
    c.fillRect(0, 0, 512, 512);
  });
  sky.add(
    new Mesh(
      new SphereGeometry(600, 32, 32),
      new MeshBasicMaterial({ map: dome, side: BackSide, fog: false, depthWrite: false }),
    ),
  );

  // Small, middle and bright stars; half of the small ones lie along the milky way.
  const pole = new Vector3(0.55, 0.45, 0.7).normalize();
  for (const { count, size, band } of [
    { count: 5000, size: 1.3, band: 0.6 },
    { count: 900, size: 2.2, band: 0.2 },
    { count: 130, size: 3.6, band: 0 },
  ]) {
    const [at, colours]: [number[], number[]] = [[], []];
    for (let i = 0; i < count; i++) {
      const star = new Vector3(random() - 0.5, random() - 0.5, random() - 0.5).normalize();
      if (random() < band) {
        star.addScaledVector(pole, -star.dot(pole) * (0.75 + random() * 0.25)).normalize();
      }
      star.y = Math.abs(star.y);
      at.push(...star.multiplyScalar(560).toArray());
      const colour = new Color().setHSL(random() > 0.7 ? 0.09 : 0.6, 0.5, 0.75 + random() * 0.2);
      colours.push(...colour.multiplyScalar(0.35 + random() * 1.4).toArray());
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new Float32BufferAttribute(at, 3));
    geometry.setAttribute("color", new Float32BufferAttribute(colours, 3));
    const material = new PointsMaterial({
      size,
      sizeAttenuation: false,
      vertexColors: true,
      transparent: true,
      blending: AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    sky.add(new Points(geometry, material));
  }

  const face = canvasTexture(256, (c) => {
    c.fillStyle = "#f4f1e4";
    c.fillRect(0, 0, 256, 256);
    spots(c, random, { count: 60, radius: 26, light: "#ffffff", dark: "#8d8c88", alpha: 0.25 });
  });
  const moon = new Mesh(
    new SphereGeometry(14, 32, 32),
    new MeshBasicMaterial({ map: face, fog: false }),
  );
  moon.material.color.setScalar(2.2);
  moon.position.copy(MOON).multiplyScalar(520);
  sky.add(moon);
  return sky;
}

/** Dunes outside of the walls; the site itself is flat, as it is for the physics. */
function dune(x: number, z: number, world: World): number {
  const [x1, y1] = world.area.from;
  const [x2, y2] = world.area.to;
  const outside = Math.hypot(Math.max(x1 - x, 0, x - x2), Math.max(y1 + z, 0, -z - y2));
  const rise = MathUtils.smoothstep(outside, 2, 45);
  const waves =
    1.7 * Math.sin(x * 0.07 + 1) * Math.cos(z * 0.06) +
    0.8 * Math.sin(x * 0.17) * Math.sin(z * 0.13 + 2);
  const hills = MathUtils.smoothstep(outside, 50, 150) * (9 + 7 * Math.sin(Math.atan2(z, x) * 5));
  return rise * (1.2 + waves) + Math.max(0, hills);
}

/** Corrugated metal for a side that is `length` metres long. */
function corrugated(length: number, colour: string, random: () => number) {
  const ribs = Math.max(4, Math.round(length * 4));
  const map = canvasTexture(512, (c) => {
    c.fillStyle = colour;
    c.fillRect(0, 0, 512, 512);
    // Rust and dust, heavier towards the ground.
    spots(c, random, { count: 500, radius: 16, light: "#e8c9a0", dark: "#3a1d10", alpha: 0.05 });
    const dust = c.createLinearGradient(0, 300, 0, 512);
    dust.addColorStop(0, "rgba(200,170,125,0)");
    dust.addColorStop(1, "rgba(200,170,125,.55)");
    c.fillStyle = dust;
    c.fillRect(0, 0, 512, 512);
    c.fillStyle = "rgba(0,0,0,.35)";
    c.fillRect(0, 0, 512, 14);
    c.fillRect(0, 494, 512, 18);
  });
  const bumpMap = canvasTexture(
    512,
    (c) => {
      for (let i = 0; i < 512; i++) {
        const wave = Math.sin((i / 512) * ribs * 2 * Math.PI);
        c.fillStyle = `hsl(0 0% ${50 + 50 * MathUtils.clamp(wave * 2, -1, 1)}%)`;
        c.fillRect(i, 14, 1, 480);
      }
    },
    false,
  );
  return new MeshStandardMaterial({ map, bumpMap, bumpScale: 6, roughness: 0.6, metalness: 0.2 });
}

function container(width: number, depth: number, colour: string, random: () => number) {
  const side = (length: number) => corrugated(length, colour, random);
  const top = new MeshStandardMaterial({ color: colour, roughness: 0.8 });
  const [x, z] = [side(depth), side(width)];
  return new Mesh(new BoxGeometry(width, BOX_HEIGHT, depth), [x, x, top, top, z, z]);
}

function tank(radius: number, colour: string, random: () => number) {
  const side = corrugated(2 * Math.PI * radius, colour, random);
  const top = new MeshStandardMaterial({ color: colour, roughness: 0.8 });
  return new Mesh(new CylinderGeometry(radius, radius, BOX_HEIGHT, 48), [side, top, top]);
}

/** Puts an object on the ground where the body stands, as large as fits into it. */
function fitted(object: Object3D, { at: [x, y], size, radius = 0, rotation = 0 }: Body) {
  const bounds = new Box3().setFromObject(object);
  const [is, middle] = [bounds.getSize(new Vector3()), bounds.getCenter(new Vector3())];
  const [width, depth] = size ?? [2 * radius, 2 * radius];
  const scale = Math.min(width / is.x, depth / is.z);
  if (!Number.isFinite(scale) || scale <= 0) throw new Error("the model is empty");
  object.position.sub(new Vector3(middle.x, bounds.min.y, middle.z));
  const group = new Group().add(object);
  group.scale.setScalar(scale);
  group.rotation.y = -MathUtils.degToRad(rotation);
  group.position.set(x, 0, -y);
  return group;
}

/** An obstacle without a model: a container or a tank. */
function plain(body: Body, colour: number, random: () => number) {
  const { size, radius = 0 } = body;
  const paint = CONTAINER_COLOURS[colour % CONTAINER_COLOURS.length] ?? "#b4532a";
  return fitted(
    size ? container(size[0], size[1], paint, random) : tank(radius, paint, random),
    body,
  );
}

/** The text in the largest letters that fit onto the board, with the breaks between words. */
function drawText(c: CanvasRenderingContext2D, text: string, width: number, height: number) {
  let lines: string[] = [];
  let size = height * 0.6;
  for (; size > 4; size *= 0.94) {
    c.font = `bold ${size}px sans-serif`;
    lines = text.split("\n").flatMap((paragraph) => {
      const rows: string[] = [];
      for (const word of paragraph.split(/\s+/)) {
        const row = rows.length > 0 ? `${rows.at(-1)} ${word}` : word;
        if (rows.length > 0 && c.measureText(row).width <= width) rows[rows.length - 1] = row;
        else rows.push(word);
      }
      return rows;
    });
    const widest = Math.max(...lines.map((line) => c.measureText(line).width));
    if (widest <= width && lines.length * size * 1.15 <= height) break;
  }
  lines.forEach((line, i) => {
    c.fillText(line, 0, (i - (lines.length - 1) / 2) * size * 1.15);
  });
}

/** A white board on two posts; the text stands only on the front. */
function billboard({ size: [width, depth], text }: Billboard) {
  const height = 1.6;
  const label = canvasTexture(1024, (c) => {
    // The texture is stretched over the board, so draw in centimetres of the board.
    const [w, h] = [width * 100, height * 100];
    c.scale(1024 / w, 1024 / h);
    c.fillStyle = "#f8fafc";
    c.fillRect(0, 0, w, h);
    c.strokeStyle = c.fillStyle = "#111827";
    c.lineWidth = 4;
    c.strokeRect(5, 5, w - 10, h - 10);
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.translate(w / 2, h / 2);
    drawText(c, text, w - 50, h - 30);
  });
  const metal = new MeshStandardMaterial({ color: "#6b7280", roughness: 0.6, metalness: 0.4 });
  const front = new MeshStandardMaterial({ map: label, roughness: 0.7 });
  const board = new Mesh(new BoxGeometry(width, height, depth / 2), [
    metal,
    metal,
    metal,
    metal,
    front,
    metal,
  ]);
  board.position.y = BOX_HEIGHT - height / 2;
  const group = new Group().add(board);
  for (const side of [-1, 1]) {
    const post = new Mesh(new BoxGeometry(0.12, BOX_HEIGHT, depth / 2), metal);
    // Behind the board.
    post.position.set(side * (width / 2 - 0.3), BOX_HEIGHT / 2, -depth / 2);
    group.add(post);
  }
  return group;
}

async function loadModel(url: string): Promise<Object3D> {
  const response = await fetch(url, { signal: AbortSignal.timeout(MODEL_TIMEOUT_MS) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return (await new GLTFLoader().parseAsync(await response.arrayBuffer(), "")).scene;
}

function castShadows(object: Object3D) {
  object.traverse((part) => {
    if (part instanceof Mesh && !(part instanceof Sky)) {
      part.castShadow = part.receiveShadow = true;
    }
  });
}

function tagSign(name: string) {
  const group = new Group();
  const metal = new MeshStandardMaterial({ color: "#6b7280", roughness: 0.4, metalness: 0.7 });
  const post = new Mesh(new CylinderGeometry(0.04, 0.05, 0.6, 16), metal);
  post.position.y = 0.3;
  const label = canvasTexture(256, (c) => {
    c.fillStyle = "#0b4f9c";
    c.fillRect(0, 0, 256, 256);
    c.strokeStyle = c.fillStyle = "#ffffff";
    c.lineWidth = 10;
    c.strokeRect(14, 14, 228, 228);
    c.textAlign = "center";
    c.textBaseline = "middle";
    // A name can have up to 20 characters.
    c.font = `bold ${Math.min(170, 330 / name.length)}px sans-serif`;
    c.fillText(name, 128, 136);
  });
  // A letter on every side, so a tag has the same look from everywhere.
  const sign = new Mesh(
    new BoxGeometry(0.6, 0.6, 0.6),
    new MeshStandardMaterial({ map: label, roughness: 0.5 }),
  );
  sign.position.y = 0.85;
  group.add(post, sign);
  return group;
}

function baseCamp() {
  const group = new Group();
  const size = BASE_HALF_SIZE * 2;
  const pad = new Mesh(
    new BoxGeometry(size, 0.04, size),
    new MeshStandardMaterial({
      roughness: 0.8,
      map: canvasTexture(512, (c) => {
        c.fillStyle = "#4b5563";
        c.fillRect(0, 0, 512, 512);
        c.strokeStyle = "#f8fafc";
        c.lineWidth = 14;
        c.strokeRect(20, 20, 472, 472);
        c.fillStyle = "#f8fafc";
        c.font = "bold 110px sans-serif";
        c.textAlign = "center";
        c.fillText("BASE", 256, 296);
      }),
    }),
  );
  const pole = new Mesh(
    new CylinderGeometry(0.035, 0.035, 3.4, 12),
    new MeshStandardMaterial({ color: "#e5e7eb", roughness: 0.4 }),
  );
  pole.position.set(-BASE_HALF_SIZE, 1.7, BASE_HALF_SIZE);
  const flag = new Mesh(
    new BoxGeometry(1.1, 0.7, 0.02),
    new MeshStandardMaterial({ color: "#1d6fd1", roughness: 0.8 }),
  );
  flag.position.set(-BASE_HALF_SIZE + 0.57, 3, BASE_HALF_SIZE);
  group.add(pad, pole, flag);
  return group;
}

function walls(world: World) {
  const [x1, y1] = world.area.from;
  const [x2, y2] = world.area.to;
  const thick = 0.4;
  const group = new Group();
  const wall = (length: number) => {
    const map = canvasTexture(256, (c) => {
      c.fillStyle = "#b9b4a8";
      c.fillRect(0, 0, 256, 256);
      spots(c, seeded(5), {
        count: 400,
        radius: 9,
        light: "#ffffff",
        dark: "#5b5548",
        alpha: 0.08,
      });
      c.fillStyle = "#c2410c";
      c.fillRect(0, 0, 128, 44);
      c.fillStyle = "#f5f5f4";
      c.fillRect(128, 0, 128, 44);
    });
    map.repeat.set(length / 2, 1);
    return new Mesh(
      new BoxGeometry(length, WALL_HEIGHT, thick),
      new MeshStandardMaterial({ map, roughness: 0.9 }),
    );
  };
  const [width, height] = [x2 - x1 + 2 * thick, y2 - y1 + 2 * thick];
  for (const y of [y1 - thick / 2, y2 + thick / 2]) {
    const mesh = wall(width);
    mesh.position.set((x1 + x2) / 2, WALL_HEIGHT / 2, -y);
    group.add(mesh);
  }
  for (const x of [x1 - thick / 2, x2 + thick / 2]) {
    const mesh = wall(height);
    mesh.rotation.y = Math.PI / 2;
    mesh.position.set(x, WALL_HEIGHT / 2, -(y1 + y2) / 2);
    group.add(mesh);
  }
  return group;
}

function stones(
  random: () => number,
  {
    count,
    colour,
    place,
  }: {
    count: number;
    colour: ColorRepresentation;
    place: () => { at: Vector3; size: Vector3 };
  },
) {
  const material = new MeshStandardMaterial({ color: colour, roughness: 0.95, flatShading: true });
  const mesh = new InstancedMesh(new DodecahedronGeometry(1, 1), material, count);
  const turn = new Quaternion();
  for (let i = 0; i < count; i++) {
    const { at, size } = place();
    turn.setFromAxisAngle(new Vector3(random(), random(), random()).normalize(), random() * 6);
    mesh.setMatrixAt(i, new Matrix4().compose(at, turn, size));
    mesh.setColorAt(i, new Color(colour).multiplyScalar(0.7 + random() * 0.5));
  }
  return mesh;
}

export class Camera {
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly sun = new DirectionalLight("#ffe9c9", 5);
  private readonly lamps: SpotLight[] = [];
  private readonly sky: Object3D;
  private readonly lens = new PerspectiveCamera(50, WIDTH / HEIGHT, 0.05, 900);

  /** Throws when the browser has no WebGL. */
  static async open({
    world,
    billboards,
    modelUrls,
    night,
  }: Pick<RobotPublic, "world" | "billboards" | "modelUrls" | "night">): Promise<Camera> {
    const camera = new Camera(world, billboards, night);
    await camera.addModels(world.models, modelUrls);
    return camera;
  }

  private constructor(
    world: World,
    billboards: Billboard[],
    private readonly night: boolean,
  ) {
    const { scene, sun, lens } = this;
    const renderer = new WebGLRenderer({ antialias: true });
    this.renderer = renderer;
    renderer.setPixelRatio(1);
    renderer.setSize(WIDTH, HEIGHT, false);
    renderer.toneMapping = ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.55;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = PCFShadowMap;
    const halfWidth = Math.tan(MathUtils.degToRad(CAMERA_DEGREES / 2));
    lens.fov = MathUtils.radToDeg(2 * Math.atan((halfWidth * HEIGHT) / WIDTH));
    lens.updateProjectionMatrix();

    this.sky = night ? this.nightLight() : this.dayLight();
    scene.add(this.sky);
    if (night) this.addLamps();

    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -26, right: 26, top: 26, bottom: -26, far: 120 });
    sun.shadow.bias = -0.0005;
    sun.shadow.normalBias = 0.03;
    scene.add(sun, sun.target);

    this.build(world, billboards);
  }

  private dayLight() {
    const { renderer, scene } = this;
    const sky = new Sky();
    sky.scale.setScalar(800);
    const { uniforms } = sky.material;
    Object.assign(uniforms.rayleigh ?? {}, { value: 1.6 });
    Object.assign(uniforms.mieCoefficient ?? {}, { value: 0.015 });
    Object.assign(uniforms.mieDirectionalG ?? {}, { value: 0.8 });
    uniforms.sunPosition?.value.copy(SUN);
    const skyScene = new Scene();
    skyScene.add(sky);
    scene.environment = new PMREMGenerator(renderer).fromScene(skyScene).texture;
    scene.environmentIntensity = 0.14;
    scene.fog = new FogExp2(HAZE, 0.0045);
    return sky;
  }

  private nightLight() {
    const { renderer, scene, sun } = this;
    const sky = nightSky();
    scene.environment = new PMREMGenerator(renderer).fromScene(sky).texture;
    scene.environmentIntensity = 5;
    scene.fog = new FogExp2(NIGHT_HAZE, 0.009);
    sun.color.set("#9db8ff");
    sun.intensity = 1.1;
    return sky;
  }

  private addLamps() {
    for (let i = 0; i < 2; i++) {
      const lamp = new SpotLight(
        "#fff1d6",
        LAMP,
        45,
        MathUtils.degToRad(LIGHT_DEGREES / 2),
        0.6,
        1,
      );
      lamp.castShadow = true;
      lamp.shadow.mapSize.set(1024, 1024);
      lamp.shadow.camera.near = 0.2;
      lamp.shadow.bias = -0.002;
      lamp.shadow.normalBias = 0.02;
      this.lamps.push(lamp);
      this.scene.add(lamp, lamp.target);
    }
  }

  private build(world: World, billboards: Billboard[]) {
    const random = seeded(7);
    const [x1, y1] = world.area.from;
    const [x2, y2] = world.area.to;
    const centre = new Vector3((x1 + x2) / 2, 0, -(y1 + y2) / 2);

    const size = 700;
    const ground = new PlaneGeometry(size, size, 280, 280).rotateX(-Math.PI / 2);
    ground.translate(centre.x, 0, centre.z);
    const points = ground.getAttribute("position");
    for (let i = 0; i < points.count; i++) {
      points.setY(i, dune(points.getX(i), points.getZ(i), world));
    }
    ground.computeVertexNormals();
    const map = sand(random, "#c49a63", "#ecd0a0", "#7d5a35");
    const bumpMap = sand(random, "#808080", "#ffffff", "#000000");
    for (const texture of [map, bumpMap]) texture.repeat.set(size / 7, size / 7);
    this.scene.add(
      new Mesh(ground, new MeshStandardMaterial({ map, bumpMap, bumpScale: this.night ? 1 : 4 })),
    );

    this.scene.add(walls(world), baseCamp());
    world.boxes.forEach((box, i) => {
      this.scene.add(plain(boxBody(box), i, random));
    });
    world.cylinders.forEach((cylinder, i) => {
      // Not the colours of the first boxes.
      this.scene.add(plain(cylinder, i + 2, random));
    });
    for (const board of billboards) this.scene.add(fitted(billboard(board), board));
    for (const [name, [x, y]] of Object.entries(world.tags)) {
      const sign = tagSign(name);
      sign.position.set(x, 0, -y);
      this.scene.add(sign);
    }

    const pebbles = stones(random, {
      count: Math.min(4000, Math.round((x2 - x1) * (y2 - y1))),
      colour: "#a98a63",
      place: () => {
        const r = 0.015 + random() ** 3 * 0.05;
        const at = new Vector3(x1 + random() * (x2 - x1), 0, -(y1 + random() * (y2 - y1)));
        // None on the pad of the base.
        if (Math.max(Math.abs(at.x), Math.abs(at.z)) < BASE_HALF_SIZE + 0.1) at.y = -1;
        return { at, size: new Vector3(r, r * 0.6, r) };
      },
    });
    const reach = Math.max(x2 - x1, y2 - y1) / 2;
    const rocks = stones(random, {
      count: 160,
      colour: "#9a7b58",
      place: () => {
        const angle = random() * 2 * Math.PI;
        const away = reach * 1.45 + 4 + random() ** 2 * 120;
        const [x, z] = [centre.x + away * Math.cos(angle), centre.z + away * Math.sin(angle)];
        const r = 0.5 + random() ** 3 * 4;
        const wide = new Vector3(r * (0.8 + random()), r * (0.6 + random() * 0.6), r);
        return { at: new Vector3(x, dune(x, z, world), z), size: wide };
      },
    });
    this.scene.add(pebbles, rocks);
    castShadows(this.scene);
  }

  /**
   * One that cannot be loaded becomes a plain obstacle: the robot bumps into it, so the
   * picture has to show something there.
   */
  private async addModels(models: Model[], urls: (string | null)[]) {
    const files = new Map<string, Promise<Object3D>>();
    const random = seeded(11);
    await Promise.all(
      models.map(async (model, i) => {
        let object: Object3D;
        try {
          const url = urls[i];
          if (!url) throw new Error("unknown name");
          const file = files.get(url) ?? loadModel(url);
          files.set(url, file);
          object = fitted((await file).clone(), model);
        } catch (error) {
          console.warn(`robot: the 3D model ${model.src} could not be loaded`, error);
          object = plain(model, 0, random);
        }
        castShadows(object);
        this.scene.add(object);
      }),
    );
  }

  /**
   * A picture from this position in this compass direction, as a data URL. The lamps can
   * point in another direction than the camera; null turns them off.
   */
  shoot([x, y]: Point, heading: number, light: number | null): string {
    const { lens, sun, renderer, scene } = this;
    // A hair off: some graphics drivers draw garbage for a corner exactly beside the camera,
    // as the ones of the base are at 0,0.
    const angle = MathUtils.degToRad(heading + 0.013);
    lens.position.set(x + 0.0013, CAMERA_HEIGHT, -y + 0.0017);
    lens.rotation.y = -angle;
    // The shadows are drawn around what the camera sees, not on the whole site.
    sun.target.position.set(x + 16 * Math.sin(angle), 0, -y - 16 * Math.cos(angle));
    sun.position.copy(SUN).multiplyScalar(60).add(sun.target.position);

    if (this.night) {
      this.sky.position.set(x, 0, -y);
      // From straight above, not from the moon in the picture: the sides of obstacles then
      // stay dark all around, so that a text on them needs the light of the robot.
      sun.position.copy(sun.target.position).setY(60);
    }
    const beam = MathUtils.degToRad(light ?? heading);
    const [ahead, right] = [
      new Vector3(Math.sin(beam), 0, -Math.cos(beam)),
      new Vector3(Math.cos(beam), 0, Math.sin(beam)),
    ];
    this.lamps.forEach((lamp, i) => {
      // Not `visible`: another number of lights would compile every shader again.
      lamp.intensity = light === null ? 0 : LAMP;
      const side = i === 0 ? -0.15 : 0.15;
      lamp.position.copy(lens.position).addScaledVector(right, side);
      lamp.position.y = 0.45;
      lamp.target.position.copy(lamp.position).addScaledVector(ahead, 10);
      lamp.target.position.y = 1.6;
    });
    renderer.render(scene, lens);
    return renderer.domElement.toDataURL("image/jpeg", JPEG_QUALITY);
  }
}
