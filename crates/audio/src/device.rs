//! The thin layer that touches cpal. Everything here needs a real device; the logic it calls is
//! tested elsewhere without one.

use std::sync::mpsc as std_mpsc;
use std::sync::Arc;
use std::thread;
use std::time::Duration;

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{Device, FromSample, SampleFormat, SizedSample, StreamConfig};
use tokio::sync::mpsc::Sender;

use crate::capture::{CaptureCounters, CapturePipeline};
use crate::decode::StopSignal;
use crate::playback::{Output, PcmQueue};
use crate::AudioError;

/// Names of the input devices, for a settings list. The default device is not marked.
pub fn input_devices() -> Result<Vec<String>, AudioError> {
    let host = cpal::default_host();
    let devices = host.input_devices().map_err(dev_err)?;
    Ok(devices.filter_map(|d| name(&d)).collect())
}

/// Names of the output devices, for a settings list.
pub fn output_devices() -> Result<Vec<String>, AudioError> {
    let host = cpal::default_host();
    let devices = host.output_devices().map_err(dev_err)?;
    Ok(devices.filter_map(|d| name(&d)).collect())
}

fn name(d: &Device) -> Option<String> {
    d.description().ok().map(|d| d.name().to_owned())
}

fn dev_err(e: impl std::fmt::Display) -> AudioError {
    AudioError::Device(e.to_string())
}

fn find(input: bool, wanted: Option<&str>) -> Result<Device, AudioError> {
    let host = cpal::default_host();
    match wanted {
        None if input => host.default_input_device().ok_or(AudioError::NoDevice),
        None => host.default_output_device().ok_or(AudioError::NoDevice),
        Some(w) => {
            let mut devices: Box<dyn Iterator<Item = Device>> = if input {
                Box::new(host.input_devices().map_err(dev_err)?)
            } else {
                Box::new(host.output_devices().map_err(dev_err)?)
            };
            devices
                .find(|d| name(d).as_deref() == Some(w))
                .ok_or_else(|| AudioError::DeviceNotFound(w.to_owned()))
        }
    }
}

/// What the capture thread is told.
pub(crate) enum Control {
    Stop,
    Failed,
}

/// Opens the input on a new thread that owns the stream (cpal streams are not `Send` on every
/// platform) and returns once it is capturing.
pub(crate) fn spawn_capture(
    wanted: Option<String>,
    frames: Sender<Vec<i16>>,
    counters: Arc<CaptureCounters>,
) -> Result<(std_mpsc::Sender<Control>, thread::JoinHandle<()>), AudioError> {
    let (control_tx, control_rx) = std_mpsc::channel();
    let (opened_tx, opened_rx) = std_mpsc::sync_channel(1);
    let errors = control_tx.clone();
    let handle = thread::Builder::new()
        .name("jarvis-capture".into())
        .spawn(move || {
            let stream = match open_input(wanted.as_deref(), frames, Arc::clone(&counters), errors)
            {
                Ok(s) => s,
                Err(e) => {
                    let _ = opened_tx.send(Err(e));
                    return;
                }
            };
            let _ = opened_tx.send(Ok(()));
            // Any message, or the handle going away, ends the capture.
            if let Ok(Control::Failed) = control_rx.recv() {
                counters.mark_failed();
            }
            // Dropping the stream drops the pipeline and its sender, which ends the speech.
            drop(stream);
        })
        .map_err(dev_err)?;
    opened_rx
        .recv()
        .map_err(|_| AudioError::Device("capture thread ended".into()))??;
    Ok((control_tx, handle))
}

fn open_input(
    wanted: Option<&str>,
    frames: Sender<Vec<i16>>,
    counters: Arc<CaptureCounters>,
    errors: std_mpsc::Sender<Control>,
) -> Result<cpal::Stream, AudioError> {
    let device = find(true, wanted)?;
    let supported = device.default_input_config().map_err(dev_err)?;
    let format = supported.sample_format();
    let config: StreamConfig = supported.into();
    let pipeline = CapturePipeline::new(
        config.sample_rate,
        usize::from(config.channels),
        frames,
        counters,
    );
    let stream = match format {
        SampleFormat::I8 => build_input::<i8>(&device, &config, pipeline, errors),
        SampleFormat::I16 => build_input::<i16>(&device, &config, pipeline, errors),
        SampleFormat::I32 => build_input::<i32>(&device, &config, pipeline, errors),
        SampleFormat::U8 => build_input::<u8>(&device, &config, pipeline, errors),
        SampleFormat::U16 => build_input::<u16>(&device, &config, pipeline, errors),
        SampleFormat::U32 => build_input::<u32>(&device, &config, pipeline, errors),
        SampleFormat::F32 => build_input::<f32>(&device, &config, pipeline, errors),
        SampleFormat::F64 => build_input::<f64>(&device, &config, pipeline, errors),
        other => return Err(AudioError::Unsupported(other.to_string())),
    }?;
    stream.play().map_err(dev_err)?;
    Ok(stream)
}

fn build_input<T>(
    device: &Device,
    config: &StreamConfig,
    mut pipeline: CapturePipeline,
    errors: std_mpsc::Sender<Control>,
) -> Result<cpal::Stream, AudioError>
where
    T: SizedSample,
    f32: FromSample<T>,
{
    device
        .build_input_stream::<T, _, _>(
            *config,
            move |data: &[T], _: &cpal::InputCallbackInfo| pipeline.push(data),
            move |e: cpal::Error| {
                if !is_transient(&e) {
                    let _ = errors.send(Control::Failed);
                }
            },
            None,
        )
        .map_err(dev_err)
}

fn is_transient(e: &cpal::Error) -> bool {
    matches!(
        e.kind(),
        cpal::ErrorKind::Xrun | cpal::ErrorKind::RealtimeDenied
    )
}

/// Opens the output for a playback, on the playback thread.
pub(crate) fn open_output(
    wanted: Option<&str>,
    queue: Arc<PcmQueue>,
    stop: Arc<StopSignal>,
) -> Result<Output, AudioError> {
    let device = find(false, wanted)?;
    let supported = device.default_output_config().map_err(dev_err)?;
    let format = supported.sample_format();
    let config: StreamConfig = supported.into();
    let stream = match format {
        SampleFormat::I8 => build_output::<i8>(&device, &config, queue, stop),
        SampleFormat::I16 => build_output::<i16>(&device, &config, queue, stop),
        SampleFormat::I32 => build_output::<i32>(&device, &config, queue, stop),
        SampleFormat::U8 => build_output::<u8>(&device, &config, queue, stop),
        SampleFormat::U16 => build_output::<u16>(&device, &config, queue, stop),
        SampleFormat::U32 => build_output::<u32>(&device, &config, queue, stop),
        SampleFormat::F32 => build_output::<f32>(&device, &config, queue, stop),
        SampleFormat::F64 => build_output::<f64>(&device, &config, queue, stop),
        other => return Err(AudioError::Unsupported(other.to_string())),
    }?;
    stream.play().map_err(dev_err)?;
    Ok(Output {
        rate: config.sample_rate,
        // Shared-mode WASAPI buffers are about 10 to 30 ms; leave room for the last one.
        tail: Duration::from_millis(120),
        guard: Box::new(stream),
    })
}

fn build_output<T>(
    device: &Device,
    config: &StreamConfig,
    queue: Arc<PcmQueue>,
    stop: Arc<StopSignal>,
) -> Result<cpal::Stream, AudioError>
where
    T: SizedSample + FromSample<f32>,
{
    let channels = usize::from(config.channels);
    let (failed_queue, failed_stop) = (Arc::clone(&queue), Arc::clone(&stop));
    device
        .build_output_stream::<T, _, _>(
            *config,
            move |data: &mut [T], _: &cpal::OutputCallbackInfo| {
                queue.fill(data, channels, &stop);
            },
            // A dead device would otherwise leave the playback waiting forever to drain.
            move |e: cpal::Error| {
                if !is_transient(&e) {
                    failed_queue.fail(&failed_stop);
                }
            },
            None,
        )
        .map_err(dev_err)
}
