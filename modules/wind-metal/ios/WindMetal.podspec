Pod::Spec.new do |s|
  s.name           = 'WindMetal'
  s.version        = '1.0.0'
  s.summary        = '120fps Metal GPU curved wind streamline overlay for UAV Drone'
  s.description    = 'Pure Swift + Metal MTKView Expo module rendering smooth anti-aliased wind streamlines on GPU.'
  s.license        = 'MIT'
  s.author         = 'UAV Drone'
  s.homepage       = 'https://github.com/Itachisann/uav-drone'
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { :path => '.' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.frameworks = 'Metal', 'MetalKit', 'QuartzCore'

  s.source_files = "**/*.{h,m,swift}"
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }
end
