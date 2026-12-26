import ExpoModulesCore

public class WindMetalModule: Module {
  public func definition() -> ModuleDefinition {
    Name("WindMetal")

    View(WindMetalView.self) {
      Prop("sectors") { (view: WindMetalView, sectors: [[String: Double]]) in
        view.setSectors(sectors)
      }

      Prop("maxWindKmh") { (view: WindMetalView, maxWindKmh: Double) in
        view.setMaxWindKmh(maxWindKmh)
      }

      Prop("strokeScale") { (view: WindMetalView, strokeScale: Double) in
        view.setStrokeScale(strokeScale)
      }

      Prop("restartToken") { (view: WindMetalView, restartToken: Int) in
        view.setRestartToken(restartToken)
      }

      Prop("paused") { (view: WindMetalView, paused: Bool) in
        view.setPaused(paused)
      }
    }
  }
}
