Pod::Spec.new do |s|
  s.name           = 'SprintEngineVoiceRecorder'
  s.version        = '1.0.0'
  s.summary        = 'Records dictation for BuildDog as a 16 kHz, mono, 16-bit WAV file.'
  s.description    = 'The native half of dictation through a paired computer in the BuildDog phone app.'
  s.license        = 'MIT'
  s.author         = 'BuildDog'
  s.homepage       = 'https://github.com/sprintengine/builddog'
  s.platforms      = { :ios => '15.1' }
  s.swift_version  = '5.9'
  s.source         = { git: 'https://github.com/sprintengine/builddog' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }

  s.source_files = '**/*.swift'
end
