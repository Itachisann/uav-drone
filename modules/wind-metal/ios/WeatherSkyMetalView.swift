import ExpoModulesCore
import Metal
import MetalKit
import QuartzCore
import UIKit
import simd

private struct SkyUniforms {
  var resolution: SIMD2<Float>
  var timeSec: Float
  var dayAmount: Float
  var twilightAmount: Float
  var cloudDensity: Float
  var fogAmount: Float
  var rainAmount: Float
  var snowAmount: Float
  var stormAmount: Float
  var topColor: SIMD4<Float>
  var midColor: SIMD4<Float>
  var botColor: SIMD4<Float>
}

private let kWeatherSkyShaderSource = """
#include <metal_stdlib>
using namespace metal;

struct SkyUniforms {
  float2 resolution;
  float timeSec;
  float dayAmount;
  float twilightAmount;
  float cloudDensity;
  float fogAmount;
  float rainAmount;
  float snowAmount;
  float stormAmount;
  float4 topColor;
  float4 midColor;
  float4 botColor;
};

struct SkyFragIn {
  float4 position [[position]];
  float2 uv;
};

vertex SkyFragIn sky_vertex(uint vid [[vertex_id]]) {
  // Full-screen triangle (3 vertices, zero vertex buffer needed)
  float2 pos[3] = {
    float2(-1.0, -1.0),
    float2( 3.0, -1.0),
    float2(-1.0,  3.0)
  };
  SkyFragIn out;
  out.position = float4(pos[vid], 0.0, 1.0);
  // uv.y = 0 at top, 1 at bottom
  out.uv = float2((pos[vid].x + 1.0) * 0.5, (1.0 - pos[vid].y) * 0.5);
  return out;
}

static inline float hash21(float2 p) {
  p = fract(p * float2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

static inline float valueNoise(float2 p) {
  float2 i = floor(p);
  float2 f = fract(p);
  float2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + float2(1.0, 0.0));
  float c = hash21(i + float2(0.0, 1.0));
  float d = hash21(i + float2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

static inline float fbm4(float2 p) {
  float v = 0.0;
  float amp = 0.52;
  float2x2 rot = float2x2(0.80, -0.60, 0.60, 0.80);
  for (int i = 0; i < 4; i++) {
    v += amp * valueNoise(p);
    p = rot * p * 2.03 + float2(17.1, 31.7);
    amp *= 0.5;
  }
  return v;
}

static inline float rainLayer(float2 uv, float aspect, float t, float cols, float speed, float slant, float streakLen, float width) {
  float2 p = float2(uv.x * aspect, uv.y);
  p.x += p.y * slant;
  p.y -= t * speed;

  float2 grid = float2(cols, cols * 0.42);
  float2 gv = p * grid;
  float2 id = floor(gv);
  float2 f = fract(gv);

  float rnd = hash21(id);
  if (rnd < 0.32) return 0.0;

  float xPos = 0.18 + 0.64 * hash21(id + float2(19.3, 7.1));
  float yOffset = hash21(id + float2(4.7, 29.2));
  float dy = fract(f.y + yOffset);

  float dx = abs(f.x - xPos);
  float lineX = 1.0 - smoothstep(0.0, width, dx);
  float lineY = smoothstep(0.0, 0.14, dy) * (1.0 - smoothstep(streakLen * 0.55, streakLen, dy));
  float brightness = 0.55 + 0.45 * hash21(id + float2(2.3, 11.9));
  return lineX * lineY * brightness;
}

static inline float snowLayer(float2 uv, float aspect, float t, float scale, float speed, float radius) {
  float2 p = float2(uv.x * aspect, uv.y);
  p.x += sin(t * 0.65 + p.y * 3.2) * 0.035;
  p.y -= t * speed;

  float2 gv = p * scale;
  float2 id = floor(gv);
  float2 f = fract(gv);

  float rnd = hash21(id);
  if (rnd < 0.42) return 0.0;

  float2 center = float2(
    0.2 + 0.6 * hash21(id + float2(13.7, 5.1)),
    0.2 + 0.6 * hash21(id + float2(3.9, 21.4))
  );
  float d = length(f - center);
  float soft = 1.0 - smoothstep(radius * 0.25, radius, d);
  return soft * (0.5 + 0.5 * rnd);
}

static inline float starLayer(float2 uv, float aspect, float t, float scale) {
  float2 gv = float2(uv.x * aspect, uv.y) * scale;
  float2 id = floor(gv);
  float2 f = fract(gv);

  float rnd = hash21(id);
  if (rnd < 0.90) return 0.0;

  float2 center = float2(
    0.2 + 0.6 * hash21(id + float2(8.3, 19.1)),
    0.2 + 0.6 * hash21(id + float2(27.4, 3.2))
  );
  float d = length(f - center);
  float core = 1.0 - smoothstep(0.02, 0.11, d);
  float twinkle = 0.55 + 0.45 * sin(t * (1.6 + rnd * 3.4) + rnd * 40.0);
  return core * twinkle * (0.55 + 0.45 * fract(rnd * 17.3));
}

fragment float4 sky_fragment(
  SkyFragIn in [[stage_in]],
  constant SkyUniforms& u [[buffer(0)]]
) {
  float2 uv = in.uv;
  float aspect = max(0.35, u.resolution.x / max(1.0, u.resolution.y));
  float t = u.timeSec;

  // 1. Base atmospheric sky gradient (top -> mid -> bottom)
  float3 sky = uv.y < 0.48
    ? mix(u.topColor.rgb, u.midColor.rgb, smoothstep(0.0, 0.48, uv.y))
    : mix(u.midColor.rgb, u.botColor.rgb, smoothstep(0.48, 1.0, uv.y));

  // 2. Golden / amber twilight horizon glow
  if (u.twilightAmount > 0.005) {
    float horizonBand = exp(-pow((uv.y - 0.58) * 3.1, 2.0));
    float3 twilightCol = mix(float3(0.96, 0.44, 0.26), float3(1.0, 0.68, 0.34), smoothstep(0.25, 0.78, uv.y));
    sky = mix(sky, twilightCol, horizonBand * u.twilightAmount * 0.72);
  }

  // 3. Celestial glow (Sun by day, Moon by night) in upper-right sky
  float2 celestialPos = float2(0.84 * aspect, 0.13);
  float distCel = length(float2(uv.x * aspect, uv.y) - celestialPos);
  float clearFactor = clamp(1.0 - u.cloudDensity * 0.85 - u.fogAmount * 0.75, 0.0, 1.0);
  if (clearFactor > 0.02) {
    float haloWide = exp(-distCel * 2.7) * 0.38;
    float haloCore = exp(-distCel * 8.5) * 0.42;
    float3 sunCol = float3(1.0, 0.92, 0.72);
    float3 moonCol = float3(0.76, 0.88, 1.0);
    float3 celCol = mix(moonCol, sunCol, u.dayAmount);
    sky += celCol * (haloWide + haloCore) * clearFactor;
  }

  // 4. Twinkling starfield at night (two parallax scales in upper 62% of sky)
  float nightVis = clamp(1.0 - u.dayAmount * 1.45, 0.0, 1.0) * clamp(1.0 - u.cloudDensity * 0.9 - u.fogAmount * 0.85, 0.0, 1.0);
  if (nightVis > 0.02 && uv.y < 0.68) {
    float skyFade = 1.0 - smoothstep(0.32, 0.68, uv.y);
    float s1 = starLayer(uv, aspect, t, 26.0);
    float s2 = starLayer(uv + float2(0.37, 0.19), aspect, t * 0.8, 44.0) * 0.7;
    sky += float3(0.92, 0.96, 1.0) * (s1 + s2) * nightVis * skyFade;
  }

  // 5. Volumetric procedural clouds (2 parallax fBM layers)
  float cloudMaskTotal = 0.0;
  if (u.cloudDensity > 0.02) {
    float2 cUv1 = float2(uv.x * aspect * 1.55 + t * 0.018, uv.y * 2.1);
    float2 cUv2 = float2(uv.x * aspect * 2.45 + t * 0.010 + 4.3, uv.y * 2.9 + 1.7);

    float n1 = fbm4(cUv1);
    float n2 = fbm4(cUv2);

    float thresh = mix(0.62, 0.30, u.cloudDensity);
    float c1 = smoothstep(thresh, thresh + 0.32, n1);
    float c2 = smoothstep(thresh + 0.04, thresh + 0.36, n2);

    // Clouds concentrate more strongly in the upper 72% of the sky
    float verticalMask = 1.0 - smoothstep(0.45, 0.95, uv.y);
    float cloudAlpha = clamp((c1 * 0.68 + c2 * 0.45) * verticalMask * (0.35 + u.cloudDensity * 0.65), 0.0, 0.88);
    cloudMaskTotal = cloudAlpha;

    // Realistic cloud shading: brighter sunlit crests, darker undersides for rain/storm
    float3 dayCloudBright = mix(float3(0.96, 0.98, 1.0), float3(0.55, 0.62, 0.72), max(u.rainAmount, u.stormAmount));
    float3 nightCloudBright = mix(float3(0.24, 0.32, 0.46), float3(0.16, 0.21, 0.30), max(u.rainAmount, u.stormAmount));
    float3 cloudBase = mix(nightCloudBright, dayCloudBright, u.dayAmount);

    // Subtle twilight tint on clouds
    cloudBase = mix(cloudBase, float3(0.95, 0.62, 0.48), u.twilightAmount * 0.42);

    float crest = smoothstep(0.35, 0.78, n1) * (1.0 - uv.y * 0.45);
    float3 cloudCol = cloudBase * (0.78 + 0.32 * crest);
    sky = mix(sky, cloudCol, cloudAlpha * 0.72);
  }

  // 6. Velvety drifting fog / mist layers
  if (u.fogAmount > 0.02) {
    float2 fUv = float2(uv.x * aspect * 1.15 + t * 0.012, uv.y * 1.4);
    float fn = fbm4(fUv);
    float3 fogCol = mix(float3(0.20, 0.26, 0.32), float3(0.72, 0.78, 0.84), u.dayAmount);
    sky = mix(sky, fogCol, smoothstep(0.28, 0.82, fn) * u.fogAmount * 0.48);
  }

  // 7. Storm volumetric lightning (double-pulse illumination inside clouds)
  if (u.stormAmount > 0.05) {
    float period = 6.8;
    float cycle = floor(t / period);
    float localT = fract(t / period);
    float trigger = hash21(float2(cycle, 91.7));
    if (trigger > 0.35) {
      float f1 = exp(-pow((localT - 0.12) * 52.0, 2.0));
      float f2 = exp(-pow((localT - 0.165) * 44.0, 2.0)) * 0.72;
      float flash = (f1 + f2) * u.stormAmount;
      float2 boltPos = float2((0.2 + 0.6 * hash21(float2(cycle, 14.3))) * aspect, 0.22);
      float boltGlow = exp(-length(float2(uv.x * aspect, uv.y) - boltPos) * 2.4);
      sky += float3(0.78, 0.88, 1.0) * flash * (0.18 + 0.55 * cloudMaskTotal + 0.45 * boltGlow);
    }
  }

  // 8. 3-plane parallax GPU rain streaks (crisp, slanted, motion-blurred)
  if (u.rainAmount > 0.02) {
    float slant = 0.13 + u.stormAmount * 0.07;
    float rFar  = rainLayer(uv, aspect, t, 34.0, 1.45, slant, 0.34, 0.045) * 0.26;
    float rMid  = rainLayer(uv + float2(0.17, 0.09), aspect, t, 23.0, 2.05, slant * 1.1, 0.42, 0.055) * 0.42;
    float rNear = rainLayer(uv + float2(0.41, 0.23), aspect, t, 14.0, 2.75, slant * 1.2, 0.52, 0.068) * 0.62;
    float rain = (rFar + rMid + rNear) * u.rainAmount;
    float3 rainCol = mix(float3(0.72, 0.85, 0.98), float3(0.86, 0.94, 1.0), u.dayAmount);
    sky = mix(sky, rainCol, clamp(rain, 0.0, 0.78));
  }

  // 9. 3-plane parallax GPU snowflakes (soft drifting bokeh)
  if (u.snowAmount > 0.02) {
    float sFar  = snowLayer(uv, aspect, t, 24.0, 0.16, 0.12) * 0.35;
    float sMid  = snowLayer(uv + float2(0.29, 0.13), aspect, t, 15.0, 0.24, 0.15) * 0.58;
    float sNear = snowLayer(uv + float2(0.61, 0.47), aspect, t, 9.0, 0.33, 0.18) * 0.82;
    float snow = (sFar + sMid + sNear) * u.snowAmount;
    sky = mix(sky, float3(0.95, 0.98, 1.0), clamp(snow, 0.0, 0.85));
  }

  // Subtle dark vignette at very bottom so bottom tab bar & cards stay crisp
  float bottomVignette = smoothstep(0.75, 1.0, uv.y) * 0.14;
  sky *= (1.0 - bottomVignette);

  return float4(clamp(sky, 0.0, 1.0), 1.0);
}
"""

public final class WeatherSkyMetalView: ExpoView, MTKViewDelegate {
  private let mtkView: MTKView
  private var device: MTLDevice?
  private var commandQueue: MTLCommandQueue?
  private var pipelineState: MTLRenderPipelineState?
  private let startTimeSec: CFTimeInterval = CACurrentMediaTime()
  private var lastFrameSec: CFTimeInterval = CACurrentMediaTime()

  // Target weather state from React props
  private var targetKind: String = "clear"
  private var targetDayAmount: Float = 0.0
  private var targetTwilightAmount: Float = 0.0
  private var isExternallyPaused: Bool = false

  // Smoothly interpolated current state for zero-jank scrubbing
  private var curDayAmount: Float = 0.0
  private var curTwilight: Float = 0.0
  private var curCloud: Float = 0.0
  private var curFog: Float = 0.0
  private var curRain: Float = 0.0
  private var curSnow: Float = 0.0
  private var curStorm: Float = 0.0
  private var curTop = SIMD3<Float>(0.02, 0.035, 0.08)
  private var curMid = SIMD3<Float>(0.05, 0.10, 0.21)
  private var curBot = SIMD3<Float>(0.09, 0.17, 0.33)
  private var hasInitializedState: Bool = false

  public required init(appContext: AppContext? = nil) {
    let mtlDevice = MTLCreateSystemDefaultDevice()
    let view = MTKView(frame: .zero, device: mtlDevice)
    self.mtkView = view
    self.device = mtlDevice

    super.init(appContext: appContext)

    isOpaque = true
    backgroundColor = UIColor(red: 0.03, green: 0.05, blue: 0.10, alpha: 1.0)
    isUserInteractionEnabled = false

    view.frame = bounds
    view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    view.isOpaque = true
    view.clearColor = MTLClearColor(red: 0.03, green: 0.05, blue: 0.10, alpha: 1.0)
    view.colorPixelFormat = .bgra8Unorm
    view.framebufferOnly = true
    view.preferredFramesPerSecond = 60
    view.enableSetNeedsDisplay = false
    view.isPaused = false
    view.delegate = self

    addSubview(view)
    setupPipeline()
  }

  public override func layoutSubviews() {
    super.layoutSubviews()
    mtkView.frame = bounds
  }

  public override func didMoveToWindow() {
    super.didMoveToWindow()
    updatePauseState()
  }

  func setKind(_ kind: String) {
    targetKind = kind
    // Boost to 120fps during active precipitation for silky-smooth rain/snow streaks
    let highMotion = (kind == "rain" || kind == "storm" || kind == "snow")
    mtkView.preferredFramesPerSecond = highMotion ? 120 : 60
  }

  func setDayAmount(_ value: Double) {
    targetDayAmount = Float(max(0.0, min(1.0, value)))
  }

  func setTwilightAmount(_ value: Double) {
    targetTwilightAmount = Float(max(0.0, min(1.0, value)))
  }

  func setPaused(_ paused: Bool) {
    isExternallyPaused = paused
    updatePauseState()
  }

  private func updatePauseState() {
    mtkView.isPaused = isExternallyPaused || window == nil
  }

  private func setupPipeline() {
    guard let device = device else { return }
    commandQueue = device.makeCommandQueue()

    do {
      let library = try device.makeLibrary(source: kWeatherSkyShaderSource, options: nil)
      guard
        let vertexFn = library.makeFunction(name: "sky_vertex"),
        let fragmentFn = library.makeFunction(name: "sky_fragment")
      else {
        return
      }

      let desc = MTLRenderPipelineDescriptor()
      desc.vertexFunction = vertexFn
      desc.fragmentFunction = fragmentFn
      desc.colorAttachments[0].pixelFormat = mtkView.colorPixelFormat
      pipelineState = try device.makeRenderPipelineState(descriptor: desc)
    } catch {
      pipelineState = nil
    }
  }

  private func palette(for kind: String, day: Float) -> (SIMD3<Float>, SIMD3<Float>, SIMD3<Float>) {
    func rgb(_ r: Float, _ g: Float, _ b: Float) -> SIMD3<Float> {
      SIMD3<Float>(r / 255.0, g / 255.0, b / 255.0)
    }
    let night: (SIMD3<Float>, SIMD3<Float>, SIMD3<Float>)
    let daytime: (SIMD3<Float>, SIMD3<Float>, SIMD3<Float>)

    switch kind {
    case "partlyCloudy":
      night = (rgb(8, 14, 27), rgb(20, 32, 56), rgb(34, 50, 78))
      daytime = (rgb(24, 70, 122), rgb(46, 94, 145), rgb(77, 122, 168))
    case "cloudy":
      night = (rgb(10, 17, 29), rgb(23, 34, 51), rgb(35, 49, 69))
      daytime = (rgb(36, 53, 71), rgb(57, 77, 99), rgb(80, 102, 125))
    case "fog":
      night = (rgb(20, 27, 34), rgb(35, 45, 56), rgb(50, 63, 75))
      daytime = (rgb(53, 66, 77), rgb(74, 89, 102), rgb(97, 113, 126))
    case "rain":
      night = (rgb(9, 17, 29), rgb(20, 34, 52), rgb(31, 49, 71))
      daytime = (rgb(22, 35, 51), rgb(37, 55, 76), rgb(52, 73, 96))
    case "snow":
      night = (rgb(14, 23, 36), rgb(28, 43, 62), rgb(42, 62, 84))
      daytime = (rgb(38, 56, 75), rgb(62, 84, 107), rgb(88, 112, 135))
    case "storm":
      night = (rgb(6, 8, 15), rgb(17, 22, 38), rgb(27, 33, 54))
      daytime = (rgb(14, 19, 33), rgb(27, 34, 54), rgb(40, 47, 71))
    default: // clear
      night = (rgb(5, 9, 20), rgb(13, 25, 54), rgb(24, 44, 84))
      daytime = (rgb(14, 67, 135), rgb(30, 97, 176), rgb(60, 129, 201))
    }

    let t = max(0, min(1, day))
    return (
      night.0 + (daytime.0 - night.0) * t,
      night.1 + (daytime.1 - night.1) * t,
      night.2 + (daytime.2 - night.2) * t
    )
  }

  private func targetWeatherFactors() -> (cloud: Float, fog: Float, rain: Float, snow: Float, storm: Float) {
    switch targetKind {
    case "partlyCloudy": return (0.45, 0.0, 0.0, 0.0, 0.0)
    case "cloudy":       return (0.85, 0.1, 0.0, 0.0, 0.0)
    case "fog":          return (0.55, 0.9, 0.0, 0.0, 0.0)
    case "rain":         return (0.90, 0.15, 0.85, 0.0, 0.0)
    case "snow":         return (0.82, 0.25, 0.0, 0.92, 0.0)
    case "storm":        return (1.00, 0.20, 1.00, 0.0, 1.00)
    default:             return (0.05, 0.0, 0.0, 0.0, 0.0)
    }
  }

  // MARK: - MTKViewDelegate

  public func mtkView(_ view: MTKView, drawableSizeWillChange size: CGSize) {}

  public func draw(in view: MTKView) {
    guard
      let pipelineState = pipelineState,
      let commandQueue = commandQueue,
      let renderPassDesc = view.currentRenderPassDescriptor,
      let drawable = view.currentDrawable,
      let cmdBuffer = commandQueue.makeCommandBuffer(),
      let encoder = cmdBuffer.makeRenderCommandEncoder(descriptor: renderPassDesc)
    else {
      return
    }

    let now = CACurrentMediaTime()
    let dt = Float(max(0.001, min(0.1, now - lastFrameSec)))
    lastFrameSec = now
    let elapsed = Float(max(0.0, now - startTimeSec))

    let factors = targetWeatherFactors()
    let pal = palette(for: targetKind, day: targetDayAmount)

    if !hasInitializedState {
      hasInitializedState = true
      curDayAmount = targetDayAmount
      curTwilight = targetTwilightAmount
      curCloud = factors.cloud
      curFog = factors.fog
      curRain = factors.rain
      curSnow = factors.snow
      curStorm = factors.storm
      curTop = pal.0
      curMid = pal.1
      curBot = pal.2
    } else {
      let alpha = min(1.0, dt * 6.5)
      curDayAmount += (targetDayAmount - curDayAmount) * alpha
      curTwilight += (targetTwilightAmount - curTwilight) * alpha
      curCloud += (factors.cloud - curCloud) * alpha
      curFog += (factors.fog - curFog) * alpha
      curRain += (factors.rain - curRain) * alpha
      curSnow += (factors.snow - curSnow) * alpha
      curStorm += (factors.storm - curStorm) * alpha
      curTop += (pal.0 - curTop) * alpha
      curMid += (pal.1 - curMid) * alpha
      curBot += (pal.2 - curBot) * alpha
    }

    let dSize = view.drawableSize
    var uniforms = SkyUniforms(
      resolution: SIMD2<Float>(Float(max(1.0, dSize.width)), Float(max(1.0, dSize.height))),
      timeSec: elapsed,
      dayAmount: curDayAmount,
      twilightAmount: curTwilight,
      cloudDensity: curCloud,
      fogAmount: curFog,
      rainAmount: curRain,
      snowAmount: curSnow,
      stormAmount: curStorm,
      topColor: SIMD4<Float>(curTop.x, curTop.y, curTop.z, 1.0),
      midColor: SIMD4<Float>(curMid.x, curMid.y, curMid.z, 1.0),
      botColor: SIMD4<Float>(curBot.x, curBot.y, curBot.z, 1.0)
    )

    encoder.setRenderPipelineState(pipelineState)
    encoder.setFragmentBytes(&uniforms, length: MemoryLayout<SkyUniforms>.stride, index: 0)
    encoder.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3)
    encoder.endEncoding()

    cmdBuffer.present(drawable)
    cmdBuffer.commit()
  }
}
