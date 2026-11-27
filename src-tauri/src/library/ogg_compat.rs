use opuscule::{Decoder as OpusDecoder, MsDecoder, SampleRate};
use std::{
    fs::File,
    io::{BufWriter, ErrorKind, Seek, SeekFrom, Write},
    sync::atomic::{AtomicBool, Ordering},
};
use symphonia::core::{
    audio::SampleBuffer,
    codecs::{CodecParameters, Decoder, DecoderOptions, CODEC_TYPE_OPUS, CODEC_TYPE_VORBIS},
    errors::Error,
    formats::{FormatOptions, FormatReader, Packet},
    io::{MediaSourceStream, MediaSourceStreamOptions},
    meta::MetadataOptions,
    probe::Hint,
};

const MAX_WAV_BYTES: u32 = 1 << 30;
const MAX_SOURCE_BYTES: u64 = 256 * 1024 * 1024;

fn media_error(error: impl std::fmt::Display) -> String {
    format!("[invalid_response] 无法解码 Ogg 音频：{error}")
}

#[derive(Clone, Copy, PartialEq, Eq)]
struct PcmSpec {
    rate: u32,
    channels: u16,
    mask: u32,
}

struct AudioDecoder {
    id: u32,
    spec: PcmSpec,
    remaining_frames: Option<u64>,
    codec: Codec,
}

enum Codec {
    Vorbis {
        decoder: Box<dyn Decoder>,
        buffer: Option<SampleBuffer<f32>>,
    },
    Opus {
        decoder: Box<MsDecoder>,
        streams: Vec<OpusDecoder>,
        buffer: Vec<f32>,
        gain: f32,
        pre_skip: usize,
    },
}

impl AudioDecoder {
    fn new(format: &dyn FormatReader) -> Result<Self, String> {
        let track = format
            .tracks()
            .iter()
            .find(|track| {
                matches!(
                    track.codec_params.codec,
                    CODEC_TYPE_VORBIS | CODEC_TYPE_OPUS
                )
            })
            .ok_or("[unsupported] 兼容播放支持 Ogg Vorbis 和 Ogg Opus")?;
        let params = &track.codec_params;
        let rate = params
            .sample_rate
            .filter(|rate| (8_000..=384_000).contains(rate))
            .ok_or("[unsupported] Ogg 采样率不受支持")?;
        let layout = params
            .channels
            .filter(|channels| (1..=8).contains(&channels.count()))
            .ok_or("[unsupported] Ogg 声道布局不受支持")?;
        let spec = PcmSpec {
            rate,
            channels: layout.count() as u16,
            mask: layout.bits(),
        };
        let codec = if params.codec == CODEC_TYPE_OPUS {
            opus(params, spec)?
        } else {
            Codec::Vorbis {
                decoder: symphonia::default::get_codecs()
                    .make(params, &DecoderOptions::default())
                    .map_err(media_error)?,
                buffer: None,
            }
        };
        let pre_skip = match &codec {
            Codec::Opus { pre_skip, .. } => *pre_skip as u64,
            Codec::Vorbis { .. } => 0,
        };
        // Symphonia reports the Opus granule duration, which includes pre-skip.
        let remaining_frames = params
            .n_frames
            .map(|frames| frames.saturating_sub(pre_skip));
        Ok(Self {
            id: track.id,
            spec,
            remaining_frames,
            codec,
        })
    }

    fn decode(&mut self, packet: &Packet) -> Result<(&[f32], f32), String> {
        let (samples, gain) = match &mut self.codec {
            Codec::Vorbis { decoder, buffer } => {
                let samples = decoder.decode(packet).map_err(media_error)?;
                let capacity = samples.capacity();
                let spec = *samples.spec();
                if spec.rate != self.spec.rate || spec.channels.bits() != self.spec.mask {
                    return Err("[unsupported] Ogg 音频格式在播放期间发生变化".into());
                }
                if buffer.as_ref().is_none_or(|buffer| {
                    buffer.capacity() < capacity * usize::from(self.spec.channels)
                }) {
                    *buffer = Some(SampleBuffer::new(capacity as u64, spec));
                }
                let buffer = buffer.as_mut().expect("sample buffer is allocated");
                buffer.copy_interleaved_ref(samples);
                (buffer.samples(), 1.0)
            }
            Codec::Opus {
                decoder,
                streams,
                buffer,
                gain,
                pre_skip,
            } => {
                if packet.buf().is_empty() {
                    return Err(media_error("Opus 数据包为空"));
                }
                let frames = decoder
                    .decode(streams, Some(packet.buf()), buffer, false)
                    .map_err(media_error)?;
                // Read the exact pre-skip from OpusHead. The demuxer's inferred
                // start padding is ambiguous for single-page audio streams.
                let start = (*pre_skip).min(frames);
                *pre_skip -= start;
                let end = if self.remaining_frames.is_some() {
                    frames
                } else {
                    frames.saturating_sub(packet.trim_end() as usize).max(start)
                };
                let channels = usize::from(self.spec.channels);
                (&buffer[start * channels..end * channels], *gain)
            }
        };
        let channels = usize::from(self.spec.channels);
        let frames = samples.len() / channels;
        if let Some(remaining) = &mut self.remaining_frames {
            // A short Ogg can end on its first audio page without packet-level
            // end padding. Its granule duration still bounds the PCM output.
            let kept = (*remaining).min(frames as u64);
            *remaining -= kept;
            return Ok((&samples[..kept as usize * channels], gain));
        }
        Ok((samples, gain))
    }
}

fn opus(params: &CodecParameters, spec: PcmSpec) -> Result<Codec, String> {
    let channels = usize::from(spec.channels);
    let header = params
        .extra_data
        .as_deref()
        .filter(|header| header.len() >= 19 && header.starts_with(b"OpusHead"))
        .ok_or_else(|| media_error("Opus 标头不完整"))?;
    let (streams, coupled, mapping) = match header[18] {
        0 if channels <= 2 => (1, channels - 1, [0, 1][..channels].to_vec()),
        1 if header.len() >= 21 + channels => {
            // Convert RFC 7845/Vorbis channel order to the WAVEFORMATEXTENSIBLE order.
            let order: &[usize] = match channels {
                1 => &[0],
                2 => &[0, 1],
                3 => &[0, 2, 1],
                4 => &[0, 1, 2, 3],
                5 => &[0, 2, 1, 3, 4],
                6 => &[0, 2, 1, 5, 3, 4],
                7 => &[0, 2, 1, 6, 5, 3, 4],
                8 => &[0, 2, 1, 7, 5, 6, 3, 4],
                _ => return Err("[unsupported] Opus 声道布局不受支持".into()),
            };
            (
                usize::from(header[19]),
                usize::from(header[20]),
                order.iter().map(|index| header[21 + index]).collect(),
            )
        }
        _ => return Err("[unsupported] Opus 声道布局不受支持".into()),
    };
    if streams + coupled > channels {
        return Err(media_error("Opus 声道映射无效"));
    }
    let gain = f32::from(i16::from_le_bytes([header[16], header[17]]));
    let decoder = MsDecoder::new(channels, streams, coupled, &mapping).map_err(media_error)?;
    let streams = (0..streams)
        .map(|index| OpusDecoder::new(SampleRate::Hz48000, decoder.stream_channels(index)))
        .collect();
    Ok(Codec::Opus {
        decoder: Box::new(decoder),
        streams,
        buffer: vec![0.0; 5760 * channels],
        gain: 10_f32.powf(gain / (20.0 * 256.0)),
        pre_skip: usize::from(u16::from_le_bytes([header[10], header[11]])),
    })
}

fn wav_header(spec: PcmSpec, bytes: u32) -> Vec<u8> {
    let wide = spec.channels > 2;
    let fmt_size: u32 = if wide { 40 } else { 16 };
    let alignment = spec.channels * 2;
    let mut header = Vec::new();
    header.extend(b"RIFF");
    header.extend((20 + fmt_size + bytes).to_le_bytes());
    header.extend(b"WAVEfmt ");
    header.extend(fmt_size.to_le_bytes());
    header.extend((if wide { 0xfffe_u16 } else { 1 }).to_le_bytes());
    header.extend(spec.channels.to_le_bytes());
    header.extend(spec.rate.to_le_bytes());
    header.extend((spec.rate * u32::from(alignment)).to_le_bytes());
    header.extend(alignment.to_le_bytes());
    header.extend(16_u16.to_le_bytes());
    if wide {
        header.extend(22_u16.to_le_bytes());
        header.extend(16_u16.to_le_bytes());
        header.extend(spec.mask.to_le_bytes());
        header.extend([1, 0, 0, 0, 0, 0, 16, 0, 128, 0, 0, 170, 0, 56, 155, 113]);
    }
    header.extend(b"data");
    header.extend(bytes.to_le_bytes());
    header
}

pub(super) fn transcode(
    source: File,
    output: &mut File,
    cancelled: &AtomicBool,
) -> Result<u32, String> {
    if source.metadata().map_err(super::scan::io_error)?.len() > MAX_SOURCE_BYTES {
        return Err("[unsupported] Ogg 源文件超过 256 MiB".into());
    }
    let media = MediaSourceStream::new(Box::new(source), MediaSourceStreamOptions::default());
    let mut format = symphonia::default::get_probe()
        .format(
            Hint::new().with_extension("ogg"),
            media,
            &FormatOptions {
                enable_gapless: true,
                ..Default::default()
            },
            &MetadataOptions::default(),
        )
        .map_err(media_error)?
        .format;
    let mut decoder = AudioDecoder::new(format.as_ref())?;
    let spec = decoder.spec;
    let mut writer = BufWriter::new(output);
    writer
        .write_all(&wav_header(spec, 0))
        .map_err(super::scan::io_error)?;
    let mut bytes = 0_u32;
    let mut block = Vec::new();
    loop {
        if cancelled.load(Ordering::Relaxed) {
            return Err("[cancelled] 已停止生成兼容音频".into());
        }
        let packet = match format.next_packet() {
            Ok(packet) => packet,
            Err(Error::IoError(error)) if error.kind() == ErrorKind::UnexpectedEof => break,
            Err(Error::ResetRequired) => {
                decoder = AudioDecoder::new(format.as_ref())?;
                if decoder.spec != spec {
                    return Err("[unsupported] 分段 Ogg 文件的声道或采样率不一致".into());
                }
                continue;
            }
            Err(error) => return Err(media_error(error)),
        };
        if packet.track_id() != decoder.id {
            continue;
        }
        let (samples, gain) = decoder.decode(&packet)?;
        let written = u32::try_from(samples.len() * 2).map_err(media_error)?;
        bytes = bytes
            .checked_add(written)
            .filter(|bytes| *bytes <= MAX_WAV_BYTES)
            .ok_or("[unsupported] 兼容音频超过 1 GiB")?;
        block.clear();
        block.extend(samples.iter().flat_map(|sample| {
            (((sample * gain).clamp(-1.0, 1.0) * 32767.0).round() as i16).to_le_bytes()
        }));
        writer.write_all(&block).map_err(super::scan::io_error)?;
    }
    if bytes == 0 {
        return Err(media_error("没有可播放的音频帧"));
    }
    writer
        .seek(SeekFrom::Start(0))
        .map_err(super::scan::io_error)?;
    writer
        .write_all(&wav_header(spec, bytes))
        .map_err(super::scan::io_error)?;
    writer.flush().map_err(super::scan::io_error)?;
    Ok(bytes)
}

#[cfg(target_os = "macos")]
pub(super) use desktop::{is_ogg, resolve, CachedAudio};

#[cfg(target_os = "macos")]
mod desktop {
    use super::*;
    use crate::library::{asset, scan::io_error, store, LibraryState, LocalPlayback};
    use std::{
        fs,
        os::unix::fs::MetadataExt,
        path::{Path, PathBuf},
        sync::Arc,
        time::SystemTime,
    };
    use tauri::Manager;

    #[derive(PartialEq, Eq)]
    struct FileStamp(u64, SystemTime, u64, u64);

    pub(crate) struct CachedAudio {
        id: String,
        source: PathBuf,
        stamp: FileStamp,
        _file: tempfile::TempPath,
        wav: PathBuf,
    }

    struct CancelOnDrop(Arc<AtomicBool>);
    impl Drop for CancelOnDrop {
        fn drop(&mut self) {
            self.0.store(true, Ordering::Relaxed);
        }
    }

    fn stamp(metadata: fs::Metadata) -> Result<FileStamp, String> {
        Ok(FileStamp(
            metadata.len(),
            metadata.modified().map_err(io_error)?,
            metadata.dev(),
            metadata.ino(),
        ))
    }

    pub(in crate::library) fn is_ogg(path: &str) -> bool {
        Path::new(path)
            .extension()
            .and_then(|ext| ext.to_str())
            .is_some_and(|ext| ext.eq_ignore_ascii_case("ogg") || ext.eq_ignore_ascii_case("opus"))
    }

    pub(in crate::library) async fn resolve(
        window: &tauri::Webview,
        pool: &sqlx::SqlitePool,
        state: &LibraryState,
        track: store::LibraryTrack,
    ) -> Result<LocalPlayback, String> {
        let mut cache = state.ogg_cache.lock().await;
        let source = asset::readable(&track.canonical_path)?;
        let file = File::open(&source).map_err(io_error)?;
        let source_stamp = stamp(file.metadata().map_err(io_error)?)?;
        let reusable = cache.as_ref().is_some_and(|entry| {
            entry.id == track.id
                && entry.source == source
                && entry.stamp == source_stamp
                && entry.wav.is_file()
        });
        let replacement = if reusable {
            None
        } else {
            let cancellation = CancelOnDrop(Arc::new(AtomicBool::new(false)));
            let cancel = cancellation.0.clone();
            let id = track.id.clone();
            let source = source.clone();
            Some(
                tauri::async_runtime::spawn_blocking(move || {
                    let mut wav = tempfile::Builder::new()
                        .prefix("hourchord-playback-")
                        .suffix(".wav")
                        .tempfile()
                        .map_err(io_error)?;
                    transcode(file, wav.as_file_mut(), &cancel)?;
                    let wav_path = fs::canonicalize(wav.path()).map_err(io_error)?;
                    Ok::<_, String>(CachedAudio {
                        id,
                        source,
                        stamp: source_stamp,
                        _file: wav.into_temp_path(),
                        wav: wav_path,
                    })
                })
                .await
                .map_err(store::storage)??,
            )
        };
        let _guard = state.mutation.lock().await;
        let current = store::find(pool, &track.id).await?;
        let entry = replacement
            .as_ref()
            .or(cache.as_ref())
            .ok_or("[storage] 兼容音频缓存不可用")?;
        if current.canonical_path != track.canonical_path
            || stamp(fs::metadata(&source).map_err(io_error)?)? != entry.stamp
        {
            return Err("[invalid_response] 曲目在解码期间发生变化，请重试".into());
        }
        window
            .asset_protocol_scope()
            .allow_file(&entry.wav)
            .map_err(store::storage)?;
        let url = window
            .convert_file_src(&entry.wav, None)
            .map_err(store::storage)?;
        state
            .grants
            .allow_compatible_audio(window.label(), &track.id, entry.wav.clone())?;
        if replacement.is_some() {
            *cache = replacement;
        }
        Ok(LocalPlayback {
            url,
            track: current,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;

    fn fixture(data: &[u8]) -> File {
        let mut file = tempfile::tempfile().unwrap();
        file.write_all(data).unwrap();
        file.rewind().unwrap();
        file
    }

    #[test]
    fn converts_vorbis_and_opus_to_seekable_pcm_with_the_right_duration() {
        let tracks: [(&[u8], u16); 3] = [
            (include_bytes!("../../tests/fixtures/ogg-compat.ogg"), 1),
            (include_bytes!("../../tests/fixtures/ogg-compat.opus"), 2),
            (
                include_bytes!("../../tests/fixtures/ogg-compat-surround.opus"),
                6,
            ),
        ];
        for (source, channels) in tracks {
            let mut output = tempfile::tempfile().unwrap();
            let count = transcode(fixture(source), &mut output, &AtomicBool::new(false)).unwrap();
            output.rewind().unwrap();
            let mut wav = Vec::new();
            output.read_to_end(&mut wav).unwrap();
            assert_eq!(&wav[..4], b"RIFF");
            assert_eq!(&wav[8..12], b"WAVE");
            assert_eq!(
                u32::from_le_bytes(wav[4..8].try_into().unwrap()) as usize + 8,
                wav.len()
            );
            assert_eq!(
                u16::from_le_bytes(wav[22..24].try_into().unwrap()),
                channels
            );
            assert_eq!(u32::from_le_bytes(wav[24..28].try_into().unwrap()), 48_000);
            let header_bytes = if channels > 2 {
                assert_eq!(u16::from_le_bytes(wav[20..22].try_into().unwrap()), 0xfffe);
                assert_eq!(u32::from_le_bytes(wav[40..44].try_into().unwrap()), 0x3f);
                68
            } else {
                44
            };
            assert_eq!(&wav[header_bytes - 8..header_bytes - 4], b"data");
            assert_eq!(
                u32::from_le_bytes(wav[header_bytes - 4..header_bytes].try_into().unwrap()),
                count
            );
            assert_eq!(wav.len(), count as usize + header_bytes);
            let frames = count / (2 * u32::from(channels));
            assert_eq!(frames, 9600);
            assert!(wav[header_bytes..]
                .as_chunks::<2>()
                .0
                .iter()
                .any(|pair| i16::from_le_bytes(*pair).unsigned_abs() > 400));
        }
    }

    #[test]
    fn rejects_invalid_files_and_cancelled_decoding() {
        let mut output = tempfile::tempfile().unwrap();
        assert!(transcode(fixture(b"not audio"), &mut output, &AtomicBool::new(false)).is_err());
        let source = include_bytes!("../../tests/fixtures/ogg-compat.opus");
        assert!(
            transcode(fixture(source), &mut output, &AtomicBool::new(true))
                .unwrap_err()
                .starts_with("[cancelled]")
        );
    }
}
