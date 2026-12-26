param(
  [Parameter(Mandatory = $true, Position = 0)]
  [ValidateSet('on', 'off')]
  [string]$State
)

$portName = $env:SCAN_LIGHT_RELAY_PORT
if ([string]::IsNullOrWhiteSpace($portName) -or $portName -notmatch '^COM\d+$') {
  throw 'Set SCAN_LIGHT_RELAY_PORT to the relay COM port, for example COM3.'
}

$commandBytes = if ($State -eq 'on') {
  [byte[]](0xA0, 0x01, 0x01, 0xA2)
} else {
  [byte[]](0xA0, 0x01, 0x00, 0xA1)
}

$port = [System.IO.Ports.SerialPort]::new(
  $portName,
  9600,
  [System.IO.Ports.Parity]::None,
  8,
  [System.IO.Ports.StopBits]::One
)

try {
  $port.Open()
  $port.Write($commandBytes, 0, $commandBytes.Length)
  $port.BaseStream.Flush()
} finally {
  if ($port.IsOpen) {
    $port.Close()
  }
  $port.Dispose()
}
