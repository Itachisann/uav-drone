import ExpoModulesCore
import QuartzCore
import UIKit

/// Apple Weather-style native CoreAnimation sky & particle renderer (CAGradientLayer + CAEmitterLayer).
/// Runs entirely on iOS's out-of-process CoreAnimation Render Server at 120fps with ~0% CPU
/// and zero Liquid Glass ScrollView blur contention.
public final class WeatherSkyMetalView: ExpoView {
  private let skyGradient = CAGradientLayer()
  private let twilightGradient = CAGradientLayer()
  private let celestialLayer = CALayer()
  private let vignetteLayer = CAGradientLayer()
  private let lightningLayer = CALayer()

  private let starsEmitter = CAEmitterLayer()
  private let cloudsEmitter = CAEmitterLayer()
  private let fogEmitter = CAEmitterLayer()
  private let rainEmitter = CAEmitterLayer()
  private let snowEmitter = CAEmitterLayer()

  private var targetKind: String = "clear"
  private var targetDayAmount: CGFloat = 0.0
  private var targetTwilightAmount: CGFloat = 0.0
  private var isExternallyPaused: Bool = false
  private var hasLaidOutBounds: Bool = false

  // Cached procedural particle sprites (created once, shared across instances)
  private static let snowSprite: CGImage? = makeRadialSprite(size: 16, innerAlpha: 1.0, falloffPower: 1.8)
  private static let starSprite: CGImage? = makeRadialSprite(size: 8, innerAlpha: 1.0, falloffPower: 2.2)
  private static let cloudSprite: CGImage? = makeRadialSprite(size: 128, innerAlpha: 0.34, falloffPower: 2.1)
  private static let haloSprite: CGImage? = makeRadialSprite(size: 256, innerAlpha: 0.55, falloffPower: 2.6)
  private static let rainSprite: CGImage? = makeRainStreakSprite(width: 4, height: 52)

  public required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)

    isOpaque = true
    clipsToBounds = true
    isUserInteractionEnabled = false
    backgroundColor = UIColor(red: 0.03, green: 0.05, blue: 0.10, alpha: 1.0)

    setupLayers()
    applyWeatherState(animated: false)
  }

  public override func layoutSubviews() {
    super.layoutSubviews()
    let b = bounds
    guard b.width > 0, b.height > 0 else { return }

    CATransaction.begin()
    CATransaction.setDisableActions(true)

    skyGradient.frame = b
    twilightGradient.frame = b
    vignetteLayer.frame = b
    lightningLayer.frame = b

    let haloSize = min(b.width, b.height) * 0.85
    celestialLayer.frame = CGRect(
      x: b.width - haloSize * 0.62,
      y: -haloSize * 0.30,
      width: haloSize,
      height: haloSize
    )

    // Stars across upper 62% of sky
    starsEmitter.frame = b
    starsEmitter.emitterPosition = CGPoint(x: b.width * 0.5, y: b.height * 0.30)
    starsEmitter.emitterSize = CGSize(width: b.width, height: b.height * 0.60)

    // Soft clouds drifting gently across upper 55%
    cloudsEmitter.frame = b
    cloudsEmitter.emitterPosition = CGPoint(x: b.width * 0.5, y: b.height * 0.25)
    cloudsEmitter.emitterSize = CGSize(width: b.width * 1.3, height: b.height * 0.40)

    // Fog drifting across full viewport
    fogEmitter.frame = b
    fogEmitter.emitterPosition = CGPoint(x: b.width * 0.5, y: b.height * 0.52)
    fogEmitter.emitterSize = CGSize(width: b.width * 1.3, height: b.height * 0.85)

    // Rain spawned along full top edge (+ horizontal overscan for gentle wind slant)
    rainEmitter.frame = b
    rainEmitter.emitterPosition = CGPoint(x: b.width * 0.55, y: -24)
    rainEmitter.emitterSize = CGSize(width: b.width * 1.35, height: 1)

    // Fine snow spawned along full top edge
    snowEmitter.frame = b
    snowEmitter.emitterPosition = CGPoint(x: b.width * 0.52, y: -14)
    snowEmitter.emitterSize = CGSize(width: b.width * 1.25, height: 1)

    // Pre-warm emitter timelines ONLY once real screen bounds are set so particles
    // immediately fill the entire viewport top-to-bottom without clumping at (0, 0).
    if !hasLaidOutBounds {
      hasLaidOutBounds = true
      let now = CACurrentMediaTime()
      starsEmitter.beginTime = now - 10.0
      cloudsEmitter.beginTime = now - 24.0
      fogEmitter.beginTime = now - 20.0
      rainEmitter.beginTime = now - 3.0
      snowEmitter.beginTime = now - 18.0
    }

    CATransaction.commit()
  }

  public override func didMoveToWindow() {
    super.didMoveToWindow()
    updatePauseState()
  }

  func setKind(_ kind: String) {
    guard kind != targetKind else { return }
    targetKind = kind
    applyWeatherState(animated: true)
  }

  func setDayAmount(_ value: Double) {
    let clamped = CGFloat(max(0.0, min(1.0, value)))
    guard abs(clamped - targetDayAmount) > 0.005 else { return }
    targetDayAmount = clamped
    applyWeatherState(animated: true)
  }

  func setTwilightAmount(_ value: Double) {
    let clamped = CGFloat(max(0.0, min(1.0, value)))
    guard abs(clamped - targetTwilightAmount) > 0.005 else { return }
    targetTwilightAmount = clamped
    applyWeatherState(animated: true)
  }

  func setPaused(_ paused: Bool) {
    isExternallyPaused = paused
    updatePauseState()
  }

  private func updatePauseState() {
    let shouldPause = isExternallyPaused || window == nil
    let targetSpeed: Float = shouldPause ? 0.0 : 1.0
    if layer.speed != targetSpeed {
      layer.speed = targetSpeed
    }
  }

  // MARK: - Layer Setup

  private func setupLayers() {
    // 1. Base sky gradient
    skyGradient.locations = [0.0, 0.48, 1.0]
    skyGradient.startPoint = CGPoint(x: 0.5, y: 0.0)
    skyGradient.endPoint = CGPoint(x: 0.5, y: 1.0)
    layer.addSublayer(skyGradient)

    // 2. Twilight golden/amber horizon band
    twilightGradient.colors = [
      UIColor.clear.cgColor,
      UIColor(red: 0.96, green: 0.45, blue: 0.28, alpha: 0.55).cgColor,
      UIColor(red: 1.00, green: 0.68, blue: 0.34, alpha: 0.65).cgColor,
      UIColor.clear.cgColor,
    ]
    twilightGradient.locations = [0.18, 0.48, 0.66, 0.95]
    twilightGradient.startPoint = CGPoint(x: 0.5, y: 0.0)
    twilightGradient.endPoint = CGPoint(x: 0.5, y: 1.0)
    twilightGradient.opacity = 0
    layer.addSublayer(twilightGradient)

    // 3. Celestial glow (Sun / Moon)
    celestialLayer.contents = Self.haloSprite
    celestialLayer.contentsGravity = .resizeAspect
    celestialLayer.opacity = 0
    layer.addSublayer(celestialLayer)

    // 4. Twinkling starfield emitter
    starsEmitter.emitterShape = .rectangle
    starsEmitter.emitterMode = .surface
    starsEmitter.renderMode = .unordered
    starsEmitter.birthRate = 0
    let starCell = CAEmitterCell()
    starCell.contents = Self.starSprite
    starCell.birthRate = 10
    starCell.lifetime = 8.0
    starCell.lifetimeRange = 4.0
    starCell.velocity = 0
    starCell.scale = 0.28
    starCell.scaleRange = 0.22
    starCell.alphaRange = 0.45
    starCell.alphaSpeed = -0.10
    starCell.color = UIColor(red: 0.94, green: 0.97, blue: 1.0, alpha: 0.9).cgColor
    starsEmitter.emitterCells = [starCell]
    layer.addSublayer(starsEmitter)

    // 5. Soft drifting clouds emitter
    cloudsEmitter.emitterShape = .rectangle
    cloudsEmitter.emitterMode = .surface
    cloudsEmitter.renderMode = .unordered
    cloudsEmitter.birthRate = 0
    let cloudFar = CAEmitterCell()
    cloudFar.contents = Self.cloudSprite
    cloudFar.birthRate = 0.32
    cloudFar.lifetime = 34.0
    cloudFar.lifetimeRange = 10.0
    cloudFar.velocity = 8.0
    cloudFar.velocityRange = 4.0
    cloudFar.emissionLongitude = .pi * 0.5
    cloudFar.scale = 2.4
    cloudFar.scaleRange = 1.1
    cloudFar.alphaRange = 0.14
    cloudFar.alphaSpeed = -0.008
    cloudFar.color = UIColor(white: 1.0, alpha: 0.42).cgColor
    cloudsEmitter.emitterCells = [cloudFar]
    layer.addSublayer(cloudsEmitter)

    // 6. Soft drifting fog emitter
    fogEmitter.emitterShape = .rectangle
    fogEmitter.emitterMode = .surface
    fogEmitter.renderMode = .unordered
    fogEmitter.birthRate = 0
    let fogCell = CAEmitterCell()
    fogCell.contents = Self.cloudSprite
    fogCell.birthRate = 0.45
    fogCell.lifetime = 26.0
    fogCell.velocity = 6.0
    fogCell.velocityRange = 3.0
    fogCell.emissionLongitude = .pi * 0.5
    fogCell.scale = 3.2
    fogCell.scaleRange = 1.2
    fogCell.alphaSpeed = -0.012
    fogCell.color = UIColor(red: 0.80, green: 0.86, blue: 0.92, alpha: 0.36).cgColor
    fogEmitter.emitterCells = [fogCell]
    layer.addSublayer(fogEmitter)

    // 7. Storm lightning overlay (pure CoreAnimation keyframe flash)
    lightningLayer.backgroundColor = UIColor(red: 0.82, green: 0.90, blue: 1.0, alpha: 1.0).cgColor
    lightningLayer.opacity = 0
    layer.addSublayer(lightningLayer)

    // 8. 3-plane Apple Weather-style fine rain emitter (falls full screen height)
    rainEmitter.emitterShape = .line
    rainEmitter.emitterMode = .outline
    rainEmitter.renderMode = .unordered
    rainEmitter.birthRate = 0
    rainEmitter.emitterCells = [
      makeRainCell(birthRate: 36, velocity: 540, scale: 0.45, alpha: 0.24, slantRad: 0.09),
      makeRainCell(birthRate: 28, velocity: 760, scale: 0.72, alpha: 0.42, slantRad: 0.10),
      makeRainCell(birthRate: 18, velocity: 980, scale: 0.95, alpha: 0.60, slantRad: 0.11),
    ]
    layer.addSublayer(rainEmitter)

    // 9. 3-plane Apple Weather-style fine, delicate snow emitter (falls full screen height)
    snowEmitter.emitterShape = .line
    snowEmitter.emitterMode = .outline
    snowEmitter.renderMode = .unordered
    snowEmitter.birthRate = 0
    snowEmitter.emitterCells = [
      makeSnowCell(birthRate: 16, velocity: 46, scale: 0.15, alpha: 0.42, slantRad: 0.06),
      makeSnowCell(birthRate: 12, velocity: 68, scale: 0.24, alpha: 0.70, slantRad: 0.08),
      makeSnowCell(birthRate: 8,  velocity: 92, scale: 0.34, alpha: 0.88, slantRad: 0.10),
    ]
    layer.addSublayer(snowEmitter)

    // 10. Subtle bottom vignette for crisp tab bar legibility
    vignetteLayer.colors = [
      UIColor.clear.cgColor,
      UIColor(red: 0.01, green: 0.02, blue: 0.05, alpha: 0.22).cgColor,
    ]
    vignetteLayer.locations = [0.74, 1.0]
    vignetteLayer.startPoint = CGPoint(x: 0.5, y: 0.0)
    vignetteLayer.endPoint = CGPoint(x: 0.5, y: 1.0)
    layer.addSublayer(vignetteLayer)
  }

  private func makeRainCell(
    birthRate: Float,
    velocity: CGFloat,
    scale: CGFloat,
    alpha: CGFloat,
    slantRad: CGFloat
  ) -> CAEmitterCell {
    let cell = CAEmitterCell()
    cell.contents = Self.rainSprite
    cell.birthRate = birthRate
    cell.lifetime = 2.6
    cell.velocity = velocity
    cell.velocityRange = velocity * 0.15
    cell.xAcceleration = 0
    cell.yAcceleration = 260
    // On iOS CAEmitterLayer, 0 = up (-y), .pi/2 = right (+x), .pi = down (+y).
    cell.emissionLongitude = .pi + slantRad
    cell.scale = scale
    cell.scaleRange = scale * 0.15
    cell.color = UIColor(red: 0.84, green: 0.92, blue: 1.0, alpha: alpha).cgColor
    return cell
  }

  private func makeSnowCell(
    birthRate: Float,
    velocity: CGFloat,
    scale: CGFloat,
    alpha: CGFloat,
    slantRad: CGFloat
  ) -> CAEmitterCell {
    let cell = CAEmitterCell()
    cell.contents = Self.snowSprite
    cell.birthRate = birthRate
    cell.lifetime = 24.0
    cell.lifetimeRange = 4.0
    cell.velocity = velocity
    cell.velocityRange = velocity * 0.22
    cell.xAcceleration = 0
    cell.yAcceleration = 3.0
    // On iOS CAEmitterLayer, .pi = straight down (+y); +slantRad adds a subtle natural breeze.
    cell.emissionLongitude = .pi + slantRad
    cell.emissionRange = 0.24
    cell.scale = scale
    cell.scaleRange = scale * 0.25
    cell.alphaRange = 0.18
    cell.color = UIColor(red: 0.95, green: 0.98, blue: 1.0, alpha: alpha).cgColor
    return cell
  }

  // MARK: - Weather State Application

  private func palette(for kind: String, day: CGFloat) -> [CGColor] {
    func mixC(_ n: (CGFloat, CGFloat, CGFloat), _ d: (CGFloat, CGFloat, CGFloat)) -> CGColor {
      let t = max(0, min(1, day))
      return UIColor(
        red: (n.0 + (d.0 - n.0) * t) / 255.0,
        green: (n.1 + (d.1 - n.1) * t) / 255.0,
        blue: (n.2 + (d.2 - n.2) * t) / 255.0,
        alpha: 1.0
      ).cgColor
    }

    switch kind {
    case "partlyCloudy":
      return [mixC((8, 14, 27), (24, 70, 122)), mixC((20, 32, 56), (46, 94, 145)), mixC((34, 50, 78), (77, 122, 168))]
    case "cloudy":
      return [mixC((10, 17, 29), (36, 53, 71)), mixC((23, 34, 51), (57, 77, 99)), mixC((35, 49, 69), (80, 102, 125))]
    case "fog":
      return [mixC((20, 27, 34), (53, 66, 77)), mixC((35, 45, 56), (74, 89, 102)), mixC((50, 63, 75), (97, 113, 126))]
    case "rain":
      return [mixC((9, 17, 29), (22, 35, 51)), mixC((20, 34, 52), (37, 55, 76)), mixC((31, 49, 71), (52, 73, 96))]
    case "snow":
      return [mixC((14, 23, 36), (38, 56, 75)), mixC((28, 43, 62), (62, 84, 107)), mixC((42, 62, 84), (88, 112, 135))]
    case "storm":
      return [mixC((6, 8, 15), (14, 19, 33)), mixC((17, 22, 38), (27, 34, 54)), mixC((27, 33, 54), (40, 47, 71))]
    default: // clear
      return [mixC((5, 9, 20), (14, 67, 135)), mixC((13, 25, 54), (30, 97, 176)), mixC((24, 44, 84), (60, 129, 201))]
    }
  }

  private func applyWeatherState(animated: Bool) {
    CATransaction.begin()
    CATransaction.setDisableActions(!animated)
    CATransaction.setAnimationDuration(0.32)

    skyGradient.colors = palette(for: targetKind, day: targetDayAmount)
    twilightGradient.opacity = Float(targetTwilightAmount * 0.75)

    let isClearish = (targetKind == "clear" || targetKind == "partlyCloudy")
    let isNight = targetDayAmount < 0.55

    // Sun / Moon glow
    celestialLayer.opacity = isClearish ? (targetKind == "clear" ? 0.85 : 0.45) : 0.0

    // Stars at night when clear or partly cloudy
    starsEmitter.birthRate = (isClearish && isNight) ? Float(max(0.0, 1.0 - targetDayAmount * 1.6)) : 0.0

    // Clouds
    switch targetKind {
    case "partlyCloudy": cloudsEmitter.birthRate = 0.7
    case "cloudy":       cloudsEmitter.birthRate = 1.4
    case "rain":         cloudsEmitter.birthRate = 1.5
    case "snow":         cloudsEmitter.birthRate = 1.2
    case "storm":        cloudsEmitter.birthRate = 1.8
    default:             cloudsEmitter.birthRate = 0.0
    }

    // Fog
    fogEmitter.birthRate = targetKind == "fog" ? 1.4 : 0.0

    // Rain & Storm
    if targetKind == "storm" {
      rainEmitter.birthRate = 1.35
    } else if targetKind == "rain" {
      rainEmitter.birthRate = 1.0
    } else {
      rainEmitter.birthRate = 0.0
    }

    // Fine Snow
    snowEmitter.birthRate = targetKind == "snow" ? 1.0 : 0.0

    CATransaction.commit()

    // Storm lightning keyframe animation (pure render-server animation, 0% CPU)
    if targetKind == "storm" {
      if lightningLayer.animation(forKey: "stormFlash") == nil {
        let anim = CAKeyframeAnimation(keyPath: "opacity")
        anim.values = [0.0, 0.0, 0.42, 0.05, 0.28, 0.0, 0.0]
        anim.keyTimes = [0.0, 0.82, 0.84, 0.86, 0.885, 0.92, 1.0]
        anim.duration = 7.4
        anim.repeatCount = .infinity
        anim.isRemovedOnCompletion = false
        lightningLayer.add(anim, forKey: "stormFlash")
      }
    } else {
      lightningLayer.removeAnimation(forKey: "stormFlash")
      lightningLayer.opacity = 0
    }
  }

  // MARK: - Procedural Offscreen Particle Sprites

  private static func makeRadialSprite(size: Int, innerAlpha: CGFloat, falloffPower: CGFloat) -> CGImage? {
    let colorSpace = CGColorSpaceCreateDeviceRGB()
    guard let ctx = CGContext(
      data: nil,
      width: size,
      height: size,
      bitsPerComponent: 8,
      bytesPerRow: size * 4,
      space: colorSpace,
      bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ) else { return nil }

    let steps = 8
    var colors: [CGColor] = []
    var locations: [CGFloat] = []
    for i in 0...steps {
      let t = CGFloat(i) / CGFloat(steps)
      let a = innerAlpha * pow(max(0, 1.0 - t), falloffPower)
      colors.append(UIColor(white: 1.0, alpha: a).cgColor)
      locations.append(t)
    }

    guard let grad = CGGradient(
      colorsSpace: colorSpace,
      colors: colors as CFArray,
      locations: locations
    ) else { return nil }

    let center = CGPoint(x: CGFloat(size) * 0.5, y: CGFloat(size) * 0.5)
    ctx.drawRadialGradient(
      grad,
      startCenter: center,
      startRadius: 0,
      endCenter: center,
      endRadius: CGFloat(size) * 0.5,
      options: []
    )
    return ctx.makeImage()
  }

  private static func makeRainStreakSprite(width: Int, height: Int) -> CGImage? {
    let colorSpace = CGColorSpaceCreateDeviceRGB()
    guard let ctx = CGContext(
      data: nil,
      width: width,
      height: height,
      bitsPerComponent: 8,
      bytesPerRow: width * 4,
      space: colorSpace,
      bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ) else { return nil }

    let colors = [
      UIColor(white: 1.0, alpha: 0.0).cgColor,
      UIColor(white: 1.0, alpha: 0.45).cgColor,
      UIColor(white: 1.0, alpha: 0.95).cgColor,
      UIColor(white: 1.0, alpha: 0.0).cgColor,
    ] as CFArray
    let locations: [CGFloat] = [0.0, 0.35, 0.88, 1.0]
    guard let grad = CGGradient(colorsSpace: colorSpace, colors: colors, locations: locations) else {
      return nil
    }

    let rect = CGRect(x: CGFloat(width) * 0.25, y: 0, width: CGFloat(width) * 0.5, height: CGFloat(height))
    ctx.clip(to: rect)
    ctx.drawLinearGradient(
      grad,
      start: CGPoint(x: 0, y: CGFloat(height)),
      end: CGPoint(x: 0, y: 0),
      options: []
    )
    return ctx.makeImage()
  }
}
