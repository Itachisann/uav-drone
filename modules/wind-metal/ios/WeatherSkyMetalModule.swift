import ExpoModulesCore

public class WeatherSkyMetalModule: Module {
  public func definition() -> ModuleDefinition {
    Name("WeatherSkyMetal")

    Constants([
      "supportsCardEdge": true,
    ])

    View(WeatherSkyMetalView.self) {
      Prop("kind") { (view: WeatherSkyMetalView, kind: String) in
        view.setKind(kind)
      }

      Prop("dayAmount") { (view: WeatherSkyMetalView, dayAmount: Double) in
        view.setDayAmount(dayAmount)
      }

      Prop("twilightAmount") { (view: WeatherSkyMetalView, twilightAmount: Double) in
        view.setTwilightAmount(twilightAmount)
      }

      Prop("moonPhase") { (view: WeatherSkyMetalView, moonPhase: Double) in
        view.setMoonPhase(moonPhase)
      }

      Prop("paused") { (view: WeatherSkyMetalView, paused: Bool) in
        view.setPaused(paused)
      }

      Prop("intensity") { (view: WeatherSkyMetalView, intensity: Double) in
        view.setIntensity(intensity)
      }

      Prop("cardEdge") { (view: WeatherSkyMetalView, cardEdge: Bool) in
        view.setCardEdge(cardEdge)
      }

      Prop("windX") { (view: WeatherSkyMetalView, windX: Double) in
        view.setWindX(windX)
      }

      Prop("gustFactor") { (view: WeatherSkyMetalView, gustFactor: Double) in
        view.setGustFactor(gustFactor)
      }
    }
  }
}
