import { Color, type Material } from "three"

export const wood = { base: "#efd3a9", grain: "#c59659" }

// Sample the grain in local millimetres so it continues around edges and through the holes.
export const woodSurface: Material["onBeforeCompile"] = (shader) => {
  shader.uniforms.grainColor = { value: new Color(wood.grain) }
  shader.vertexShader = `varying vec3 timber;
    ${shader.vertexShader.replace("#include <begin_vertex>", "#include <begin_vertex>\n timber = position;")}`
  shader.fragmentShader = `
    varying vec3 timber;
    uniform vec3 grainColor;
    float fiberHash(vec2 cell) {
      vec3 p = fract(cell.xyx * vec3(0.1031, 0.11369, 0.13787));
      p += dot(p, p.yzx + 19.19);
      return fract((p.x + p.y) * p.z);
    }
    float fiberNoise(vec2 uv) {
      vec2 cell = floor(uv);
      vec2 t = smoothstep(0., 1., fract(uv));
      return mix(
        mix(fiberHash(cell), fiberHash(cell+vec2(1.,0.)), t.x),
        mix(fiberHash(cell+vec2(0.,1.)), fiberHash(cell+1.), t.x), t.y);
    }
    ${shader.fragmentShader}
  `.replace(
    "#include <color_fragment>",
    `
    #include <color_fragment>
    vec2 crossCut = timber.yz + vec2(23., 44.);
    float radius = length(crossCut);
    float wave = fiberNoise(vec2(timber.x * .013, radius * .09));
    float ring = radius * .43 + wave * 1.75 + .14 * sin(timber.x * .045 + radius * .25);
    float latewood = smoothstep(.4, .99, sin(6.28318 * ring));
    float streaks = fiberNoise(vec2(timber.x * .046, ring * 7.));
    float fine = fiberNoise(vec2(timber.x * .37, ring * 23.));
    float pigment = .32 * latewood + .33 * (streaks - .35) + .18 * (fine - .5);
    diffuseColor.rgb = mix(diffuseColor.rgb, grainColor, pigment);
  `
  )
}
