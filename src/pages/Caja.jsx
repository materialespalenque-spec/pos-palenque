import { useEffect, useState, useRef } from 'react'
import { supabase } from '../lib/supabase'
import { imprimirTicket } from '../lib/ticket'
import { getSucursalId } from '../lib/config'
import { useSesion } from '../lib/sesion'
import { textoExistencias } from '../lib/existencias'
import { buscarCotizaciones, cargarCotizacion, cotizacionACarrito, marcarConvertida, estadoVisible } from '../lib/cotizaciones'

const NEGOCIO_ID  = 'b69b5ee8-b22a-426c-8426-cdf758a12b95'

const fmt = n => new Intl.NumberFormat('es-MX', {
  style: 'currency', currency: 'MXN'
}).format(n || 0)

// El costo se guarda sin IVA y los precios del carrito llevan IVA: para margen se compara costo × 1.16
const IVA_COSTO = 1.16
const fmtNum = n => (Number(n) || 0).toLocaleString('es-MX', { maximumFractionDigits: 2 })
const fmtKg  = n => (Number(n) || 0).toLocaleString('es-MX', { maximumFractionDigits: 1 })
const chip = (color, fondo) => ({ border: 'none', background: fondo, color, fontSize: '12px', fontWeight: '600', padding: '5px 10px', borderRadius: '999px', cursor: 'pointer' })
const round2 = n => Math.round((Number(n) || 0) * 100) / 100
const PAGOS_INICIALES = () => [{ id: 1, metodo: 'efectivo', valor: '' }, { id: 2, metodo: 'tarjeta', valor: '' }]
const METODOS_MIXTO = [
  { id: 'efectivo',      label: '💵 Efectivo' },
  { id: 'tarjeta',       label: '💳 Tarjeta' },
  { id: 'transferencia', label: '🏦 Transferencia' },
  { id: 'credito',       label: '📋 Crédito' },
  { id: 'saldo_a_favor', label: '💰 Saldo a favor' },
]

const METODOS_TICKET = {
  efectivo:      '💵 Efectivo',
  tarjeta:       '💳 Tarjeta',
  transferencia: '🏦 Transferencia',
  credito:       '📋 Crédito',
}

const generarFolio = () => {
  const now = new Date()
  const pad = n => String(n).padStart(2, '0')
  return `TEST-${now.getFullYear()}${pad(now.getMonth()+1)}${pad(now.getDate())}-${Date.now().toString().slice(-5)}`
}

export default function Caja() {
  const [busqueda, setBusqueda]               = useState('')
  const [resultados, setResultados]           = useState([])
  const [buscando, setBuscando]               = useState(false)
  const [seleccionado, setSeleccionado]       = useState(-1)
  const [carrito, setCarrito]                 = useState(() => {
    try {
      const g = localStorage.getItem('pos_carrito')
      return g ? JSON.parse(g) : []
    } catch { return [] }
  })
  const [enEspera, setEnEspera]               = useState(() => {
    try {
      const g = localStorage.getItem('pos_en_espera')
      return g ? JSON.parse(g) : []
    } catch { return [] }
  })
  const [mostrarEspera, setMostrarEspera]     = useState(false)
  const [descuentoGlobal, setDescuentoGlobal] = useState(0)
  // Permisos del rol
  const { tiene, perfil, sucursales } = useSesion()
  const verCostos = tiene('ver_costos')
  const MAXD = tiene('dar_descuentos') ? Number(perfil?.descuento_max ?? 0) : 0
  const puedeCrear = tiene('crear_productos')
  const verOtras = tiene('ver_otras_sucursales')
  const puedeCredito = tiene('autorizar_credito')
  const puedeCobrarOtras = tiene('cobrar_cot_otra_sucursal')
  const nomSuc = id => sucursales.find(s => s.id === id)?.nombre || ''
  const [cotTodas, setCotTodas] = useState(false)
  const [avisoDesc, setAvisoDesc] = useState('')
  const topeDesc = () => {
    setAvisoDesc(MAXD > 0 ? `Tu descuento máximo es ${MAXD}%` : 'Tu rol no puede dar descuentos')
    setTimeout(() => setAvisoDesc(''), 3500)
  }
  const [totalEditable, setTotalEditable]     = useState(false)
  // Los datos de pago guardados solo se recuperan si hay una venta en curso (carrito guardado).
  // Así una venta nueva SIEMPRE arranca limpia: efectivo, sin división y sin montos de la venta anterior.
  const [hayVentaEnCurso] = useState(() => { try { return JSON.parse(localStorage.getItem('pos_carrito') || '[]').length > 0 } catch { return false } })
  const [metodoPago, setMetodoPago]           = useState(() => (hayVentaEnCurso && localStorage.getItem('pos_metodo_pago')) || 'efectivo')
  useEffect(() => { if (!puedeCredito && metodoPago === 'credito') setMetodoPago('efectivo') }, [puedeCredito, metodoPago])
  const [pagoDividido, setPagoDividido]       = useState(() => {
    try { return hayVentaEnCurso && JSON.parse(localStorage.getItem('pos_pago_dividido') || 'false') } catch { return false }
  })
  const [pagosSplit, setPagosSplit]           = useState(() => {
    try {
      const g = hayVentaEnCurso && localStorage.getItem('pos_pagos_split')
      const arr = g ? JSON.parse(g) : null
      return Array.isArray(arr) && arr.length >= 2 && arr.every(x => 'valor' in x) ? arr : PAGOS_INICIALES()
    } catch { return PAGOS_INICIALES() }
  })
  const [montoPago, setMontoPago]             = useState('')
  const [contacto, setContacto]               = useState(() => {
    try {
      const g = localStorage.getItem('pos_contacto')
      return g ? JSON.parse(g) : null
    } catch { return null }
  })
  const [busqContacto, setBusqContacto]       = useState('')
  const [contactos, setContactos]             = useState([])
  const [creandoContacto, setCreandoContacto] = useState(false)
  const [nuevoContacto, setNuevoContacto]     = useState({ nombre: '', telefono: '', colonia: '', direccion: '' })
  const [guardandoContacto, setGuardandoContacto] = useState(false)
  const [mostrarProdNuevo, setMostrarProdNuevo] = useState(false)
  const [prodNuevo, setProdNuevo]             = useState({ nombre: '', precio: '', costo: '', existencia: '', peso: '' })
  const [prodNuevoError, setProdNuevoError]   = useState('')
  const [guardandoProd, setGuardandoProd]     = useState(false)
  const [mostrarFlete, setMostrarFlete]       = useState(false)
  const [nuevoFlete, setNuevoFlete]           = useState({ descripcion: 'Flete foráneo', monto: '' })
  const [filaCarrito, setFilaCarrito]         = useState(null)
  const [cotizacionRef, setCotizacionRef]     = useState(() => {
    try { return JSON.parse(localStorage.getItem('pos_cotizacion') || 'null') } catch { return null }
  })
  const [mostrarCotiz, setMostrarCotiz]       = useState(false)
  const [qCotiz, setQCotiz]                   = useState('')
  const [cotizLista, setCotizLista]           = useState([])
  const [cargandoCotiz, setCargandoCotiz]     = useState(false)
  const [cliente, setCliente]                = useState(() => {
    try {
      const g = localStorage.getItem('pos_cliente')
      return g ? JSON.parse(g) : null
    } catch { return null }
  })
  const [busqCliente, setBusqCliente]         = useState('')
  const [clientesResultados, setClientesResultados] = useState([])
  const [procesando, setProcesando]           = useState(false)
  const [ventaExitosa, setVentaExitosa]       = useState(null)
  const [mostrarCobro, setMostrarCobro]       = useState(false)
  const [verDatos, setVerDatos]               = useState(false)
  const cobroRef = useRef(null)
  const [confirmarLimpiar, setConfirmarLimpiar] = useState(false)
  const [error, setError]                     = useState(null)
  const inputRef  = useRef(null)
  const cantRefs  = useRef({})
  const totalRef  = useRef(null)
  const [userId, setUserId] = useState(null)

useEffect(() => {
  supabase.auth.getUser().then(({ data }) => {
    if (data?.user) setUserId(data.user.id)
  })
}, [])

  useEffect(() => { inputRef.current?.focus() }, [])

  // Persistir carrito
  useEffect(() => {
    localStorage.setItem('pos_carrito', JSON.stringify(carrito))
  }, [carrito])

  // Cotización de origen (si el carrito viene de una cotización)
  useEffect(() => {
    if (cotizacionRef) localStorage.setItem('pos_cotizacion', JSON.stringify(cotizacionRef))
    else localStorage.removeItem('pos_cotizacion')
  }, [cotizacionRef])

  // Lista del selector de cotizaciones
  useEffect(() => {
    if (!mostrarCotiz) return
    const timer = setTimeout(async () => {
      setCargandoCotiz(true)
      try { setCotizLista(await buscarCotizaciones({ q: qCotiz, estado: 'vigentes', limite: 12, sucursal: puedeCobrarOtras && cotTodas ? 'todas' : getSucursalId() })) } catch { setCotizLista([]) }
      setCargandoCotiz(false)
    }, 250)
    return () => clearTimeout(timer)
  }, [mostrarCotiz, qCotiz, cotTodas])

  const abrirCotizacion = async (c) => {
    try {
      const { cot, items } = await cargarCotizacion(c.id)
      if (estadoVisible(cot) !== 'vigente') { setError('Esa cotización ya no está vigente.'); return }
      const { carrito: nuevo, avisos } = await cotizacionACarrito(cot, items)
      if (carrito.length > 0) ponerEnEspera()
      setCarrito(nuevo)
      setContacto(cot.contacto || null)
      setCliente(cot.cliente || null)
      setDescuentoGlobal(0)
      setCotizacionRef({ id: cot.id, folio: cot.folio, avisos })
      setMostrarCotiz(false); setQCotiz('')
      setTimeout(() => inputRef.current?.focus(), 100)
    } catch (e) { setError(e.message) }
  }

  // Persistir contacto de entrega y cliente de facturación/crédito
  useEffect(() => {
    if (contacto) localStorage.setItem('pos_contacto', JSON.stringify(contacto))
    else localStorage.removeItem('pos_contacto')
  }, [contacto])

  useEffect(() => {
    if (cliente) localStorage.setItem('pos_cliente', JSON.stringify(cliente))
    else localStorage.removeItem('pos_cliente')
  }, [cliente])

  // Persistir método de pago y renglones de pago dividido
  useEffect(() => {
    localStorage.setItem('pos_metodo_pago', metodoPago)
  }, [metodoPago])

  useEffect(() => {
    localStorage.setItem('pos_pago_dividido', JSON.stringify(pagoDividido))
    localStorage.setItem('pos_pagos_split', JSON.stringify(pagosSplit))
  }, [pagoDividido, pagosSplit])

  // Sincronizar input total
  useEffect(() => {
    if (totalRef.current) totalRef.current.value = total.toFixed(2)
  }, [carrito, descuentoGlobal])

  // Buscar productos
  useEffect(() => {
    const timer = setTimeout(async () => {
      if (!busqueda.trim()) { setResultados([]); setSeleccionado(-1); return }
      setBuscando(true)
      const palabras = busqueda.trim().split(/\s+/)
      let query = supabase
        .from('productos')
        .select('id, nombre, clave, codigo_barras, precio_venta, costo, factor, peso_kg, precio_2, mayoreo_2, precio_3, mayoreo_3, activo, ventas_recientes, inventario(existencia, sucursal_id)')
        .eq('activo', true)
        .order('ventas_recientes', { ascending: false })
        .limit(8)
      palabras.forEach(p => {
        query = query.or(`nombre.ilike.%${p}%,clave.ilike.%${p}%,codigo_barras.ilike.%${p}%`)
      })
      const { data } = await query
      setResultados(data || [])
      setSeleccionado(-1)
      setBuscando(false)
    }, 300)
    return () => clearTimeout(timer)
  }, [busqueda])

  // Buscar contactos
  useEffect(() => {
    const timer = setTimeout(async () => {
      if (!busqContacto.trim()) { setContactos([]); return }
      const { data } = await supabase
        .from('contactos')
        .select('id, nombre, telefono, colonia, direccion')
        .ilike('nombre', `%${busqContacto}%`)
        .limit(5)
      setContactos(data || [])
    }, 300)
    return () => clearTimeout(timer)
  }, [busqContacto])

  // Buscar clientes (facturación / crédito)
  useEffect(() => {
    const timer = setTimeout(async () => {
      if (!busqCliente.trim()) { setClientesResultados([]); return }
      const { data } = await supabase
        .from('clientes')
        .select('id, nombre, rfc, telefono, credito_limite, saldo, saldo_a_favor')
        .eq('activo', true)
        .ilike('nombre', `%${busqCliente}%`)
        .limit(5)
      setClientesResultados(data || [])
    }, 300)
    return () => clearTimeout(timer)
  }, [busqCliente])

  const agregarProducto = (p) => {
    // Precio neto = precio_venta * 1.16, redondeado
    const precio = Math.round(p.precio_venta * 1.16 * 100) / 100
    const existencia = p.inventario?.find(i => i.sucursal_id === getSucursalId())?.existencia ?? 0
    setCarrito(prev => {
      const existe = prev.find(i => i.id === p.id)
      if (existe) {
        const nueva = existe.cantidad + 1
        setTimeout(() => {
          if (cantRefs.current[p.id]) cantRefs.current[p.id].value = nueva
          cantRefs.current[p.id]?.focus()
        }, 50)
        return prev.map(i => i.id === p.id ? { ...i, cantidad: nueva } : i)
      }
      setTimeout(() => {
        if (cantRefs.current[p.id]) cantRefs.current[p.id].value = 1
        cantRefs.current[p.id]?.focus()
      }, 50)
      return [...prev, {
        id: p.id, nombre: p.nombre, clave: p.clave, clave_alterna: p.codigo_barras,
        precio, costo: p.costo, factor: p.factor, peso: parseFloat(p.peso_kg) || 0, existencia,
        alt: [[p.precio_2, p.mayoreo_2, 'P2'], [p.precio_3, p.mayoreo_3, 'P3']]
          .filter(([pr]) => parseFloat(pr) > 0)
          .map(([pr, my, et]) => ({ et, precio: Math.round(parseFloat(pr) * 1.16 * 100) / 100, min: parseFloat(my) || 0 })),
        cantidad: 1, descuento: 0,
      }]
    })
    setBusqueda(''); setResultados([]); setSeleccionado(-1); setMostrarEspera(false)
  }

  const actualizarCantidad = (id, cantidad) => {
    if (cantidad <= 0) { quitarProducto(id); return }
    setCarrito(prev => prev.map(i => i.id === id ? { ...i, cantidad } : i))
  }

  const actualizarDescuento = (id, descuento) => {
    if (descuento > MAXD) { topeDesc(); descuento = MAXD }
    setCarrito(prev => prev.map(i => i.id === id ? { ...i, descuento } : i))
  }

  const abrirCrearContacto = () => {
    setNuevoContacto({ nombre: busqContacto, telefono: '', colonia: '', direccion: '' })
    setCreandoContacto(true)
  }

  const crearContactoRapido = async () => {
    if (!nuevoContacto.nombre.trim()) return
    setGuardandoContacto(true)
    const { data, error } = await supabase
      .from('contactos')
      .insert({
        negocio_id: NEGOCIO_ID,
        nombre:     nuevoContacto.nombre.trim(),
        telefono:   nuevoContacto.telefono.trim() || null,
        colonia:    nuevoContacto.colonia.trim() || null,
        direccion:  nuevoContacto.direccion.trim() || null,
      })
      .select().single()
    setGuardandoContacto(false)
    if (!error && data) {
      setContacto(data)
      setCreandoContacto(false)
      setNuevoContacto({ nombre: '', telefono: '', colonia: '', direccion: '' })
      setBusqContacto('')
      setContactos([])
    }
  }

  const agregarFlete = () => {
    const monto = parseFloat(nuevoFlete.monto)
    if (!monto || monto <= 0) return
    const descripcion = nuevoFlete.descripcion.trim() || 'Flete foráneo'
    setCarrito(prev => [...prev, {
      id: `flete-${Date.now()}`, nombre: descripcion, clave: null, clave_alterna: null,
      precio: monto, costo: 0, factor: 1, existencia: null,
      cantidad: 1, descuento: 0, esServicio: true,
    }])
    setNuevoFlete({ descripcion: 'Flete foráneo', monto: '' })
    setMostrarFlete(false)
    inputRef.current?.focus()
  }

  const abrirProductoNuevo = () => {
    if (!puedeCrear) return
    setProdNuevo({ nombre: busqueda.trim(), precio: '', costo: '', existencia: '', peso: '' })
    setProdNuevoError('')
    setMostrarProdNuevo(true)
    setBusqueda(''); setResultados([]); setSeleccionado(-1)
  }

  const cerrarProductoNuevo = () => {
    setMostrarProdNuevo(false)
    setProdNuevoError('')
    inputRef.current?.focus()
  }

  const guardarProductoNuevo = async () => {
    const precio = parseFloat(prodNuevo.precio)
    if (!prodNuevo.nombre.trim() || !(precio > 0) || guardandoProd) return
    setGuardandoProd(true)
    setProdNuevoError('')
    const existencia = parseFloat(prodNuevo.existencia) || 0
    const { data, error } = await supabase.rpc('crear_producto_nuevo', {
      p_nombre: prodNuevo.nombre.trim(),
      p_precio_venta_iva: precio,
      p_costo_iva: parseFloat(prodNuevo.costo) || 0,
      p_existencia: existencia,
      p_peso_kg: parseFloat(prodNuevo.peso) || 0,
    })
    setGuardandoProd(false)
    const p = Array.isArray(data) ? data[0] : data
    if (error || !p) {
      setProdNuevoError(error?.message || 'No se pudo crear el producto')
      return
    }
    agregarProducto({ ...p, inventario: [{ sucursal_id: getSucursalId(), existencia }] })
    setMostrarProdNuevo(false)
  }

  const quitarProducto = (id) => {
    setCarrito(prev => prev.filter(i => i.id !== id))
    inputRef.current?.focus()
  }

  const ponerEnEspera = () => {
    if (carrito.length === 0) return
    const nueva = {
      id: Date.now(),
      hora: new Date().toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' }),
      carrito: [...carrito], contacto, cliente, descuentoGlobal, cotizacionRef,
    }
    const nuevaLista = [...enEspera, nueva]
    setEnEspera(nuevaLista)
    localStorage.setItem('pos_en_espera', JSON.stringify(nuevaLista))
    setCarrito([]); localStorage.removeItem('pos_carrito')
    setContacto(null); setBusqContacto(''); setCliente(null); setBusqCliente(''); setDescuentoGlobal(0)
    setCotizacionRef(null)
    setCreandoContacto(false)
    setMostrarFlete(false)
    setFilaCarrito(null)
    cantRefs.current = {}
    inputRef.current?.focus()
  }

  const recuperarEspera = (item) => {
    if (carrito.length > 0) ponerEnEspera()
    setCarrito(item.carrito)
    setContacto(item.contacto)
    setCliente(item.cliente || null)
    setDescuentoGlobal(item.descuentoGlobal || 0)
    setCotizacionRef(item.cotizacionRef || null)
    const nuevaLista = enEspera.filter(e => e.id !== item.id)
    setEnEspera(nuevaLista)
    localStorage.setItem('pos_en_espera', JSON.stringify(nuevaLista))
    setMostrarEspera(false)
    setTimeout(() => inputRef.current?.focus(), 100)
  }

  const eliminarEspera = (id) => {
    const nuevaLista = enEspera.filter(e => e.id !== id)
    setEnEspera(nuevaLista)
    localStorage.setItem('pos_en_espera', JSON.stringify(nuevaLista))
  }

  // Escape global: cierra búsquedas y paneles abiertos, sin tocar selecciones ya hechas
  // Flechas: cuando no se está escribiendo en un campo, mueven la marca entre productos del carrito
  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === 'F12') {                       // F12 = cobrar (cierra la venta)
        e.preventDefault()
        if (!mostrarCobro) abrirCobro(false)
        return
      }
      if (e.key === 'Escape' && mostrarCobro) {    // Esc con la ventana de cobro abierta: solo la cierra y regresa a la venta
        e.preventDefault()
        cerrarCobro()
        return
      }
      if (mostrarCobro) return                     // con la ventana abierta no se mueve el carrito con las flechas
      if (e.key === 'Escape') {
        setConfirmarLimpiar(false)
        setBusqueda(''); setResultados([]); setSeleccionado(-1)
        setMostrarEspera(false)
        setMostrarFlete(false); setNuevoFlete({ descripcion: 'Flete foráneo', monto: '' })
        setBusqContacto(''); setContactos([])
        setCreandoContacto(false); setNuevoContacto({ nombre: '', telefono: '', colonia: '', direccion: '' })
        setBusqCliente(''); setClientesResultados([])
        setError(null)
        setFilaCarrito(null)
        inputRef.current?.focus()
        return
      }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        const tag = document.activeElement?.tagName
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
        if (carrito.length === 0) return
        e.preventDefault()
        setFilaCarrito(prev => {
          const idx = prev == null ? -1 : carrito.findIndex(i => i.id === prev)
          const siguiente = e.key === 'ArrowDown'
            ? Math.min(idx + 1, carrito.length - 1)
            : Math.max(idx - 1, 0)
          return carrito[siguiente]?.id ?? null
        })
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [carrito, mostrarCobro])

  // Al abrir el cobro el foco queda en la ventana (para los atajos 1-5 y Enter)
  useEffect(() => { if (mostrarCobro) setTimeout(() => cobroRef.current?.focus(), 80) }, [mostrarCobro])


  const handleKeyDown = (e) => {
    if (resultados.length === 0) return
    if (e.key === 'ArrowDown') { e.preventDefault(); setSeleccionado(prev => Math.min(prev + 1, resultados.length - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setSeleccionado(prev => Math.max(prev - 1, 0)) }
    else if (e.key === 'Enter') {
      e.preventDefault()
      if (seleccionado >= 0) agregarProducto(resultados[seleccionado])
      else if (resultados.length === 1) agregarProducto(resultados[0])
    } else if (e.key === 'Escape') {
      setBusqueda(''); setResultados([]); setSeleccionado(-1)
    }
  }

  // Cálculos — sin IVA desglosado
  const subtotalBruto = Math.round(carrito.reduce((s, i) => s + i.precio * i.cantidad, 0) * 100) / 100
  const descItems     = Math.round(carrito.reduce((s, i) => s + i.precio * i.cantidad * (i.descuento / 100), 0) * 100) / 100
  const descuentoTotal = Math.round(carrito.reduce((s, i) => s + (i.descuento > 0 ? i.precio * i.cantidad * (i.descuento / 100) : 0), 0) * 100) / 100
  const recargoTotal   = Math.round(carrito.reduce((s, i) => s + (i.descuento < 0 ? i.precio * i.cantidad * (-i.descuento / 100) : 0), 0) * 100) / 100
  const subtotal      = Math.round((subtotalBruto - descItems) * 100) / 100
  const total         = subtotal
  const pesoTotal     = carrito.reduce((s, i) => s + (i.esServicio ? 0 : (i.peso || 0) * i.cantidad), 0)
  const cambio        = Math.max(0, Number(montoPago) - total)
  const piezas        = carrito.reduce((s, i) => s + (Number(i.cantidad) || 0), 0)
  // Margen total (costo sin IVA × 1.16 contra precios con IVA)
  const costoTotal    = carrito.reduce((s, i) => s + (i.esServicio ? 0 : (i.costo / (i.factor || 1)) * IVA_COSTO * i.cantidad), 0)
  const utilidadTotal = total - costoTotal
  const margenTotal   = total > 0 ? utilidadTotal / total * 100 : 0

  // ── Pago mixto: el renglón que se captura queda fijo y el ÚLTIMO renglón sin capturar se llena solo con lo que falta.
  //    En efectivo el renglón es "lo que recibe"; si recibe de más, lo que sobra es cambio (no entra como ingreso).
  const mixto = (() => {
    const lineas = pagosSplit.map(p => ({ id: p.id, metodo: p.metodo, valor: p.valor ?? '' }))
    const num = v => Math.max(0, Number(v) || 0)
    const tipada = l => String(l.valor).trim() !== ''
    const fijoNoEfectivo = lineas.filter(l => tipada(l) && l.metodo !== 'efectivo').reduce((s, l) => s + num(l.valor), 0)
    const restante0 = round2(total - fijoNoEfectivo)
    const ef = lineas.find(l => l.metodo === 'efectivo' && tipada(l))
    const recibe = ef ? num(ef.valor) : 0
    const efAplicado = ef ? Math.max(0, Math.min(recibe, restante0)) : 0
    const sinTipar = lineas.filter(l => !tipada(l))
    const ultima = sinTipar[sinTipar.length - 1]
    const resto = round2(restante0 - efAplicado)
    const calc = lineas.map(l => {
      let monto = 0
      if (tipada(l)) monto = l.metodo === 'efectivo' ? efAplicado : num(l.valor)
      else if (ultima && l.id === ultima.id) monto = Math.max(0, resto)
      return { ...l, monto: round2(monto), auto: !tipada(l) }
    })
    const cubierto = round2(calc.reduce((s, l) => s + l.monto, 0))
    return { calc, cubierto, falta: round2(total - cubierto), cambio: (ef && restante0 >= 0) ? Math.max(0, round2(recibe - restante0)) : 0 }
  })()
  const lineasPago      = pagoDividido ? mixto.calc : [{ id: 1, metodo: metodoPago, monto: total }]
  const faltaCubrir     = pagoDividido ? mixto.falta : 0
  const cambioFinal     = pagoDividido ? mixto.cambio : cambio
  const faltaEfectivo   = !pagoDividido && metodoPago === 'efectivo' && Number(montoPago) > 0 && Number(montoPago) + 0.009 < total
  const splitUsaCredito = pagoDividido && mixto.calc.some(l => l.metodo === 'credito' && l.monto > 0)
  const excedeCredito = (pagoDividido ? splitUsaCredito : metodoPago === 'credito') && cliente && Number(cliente.credito_limite) > 0
    && (Number(cliente.saldo) + total) > Number(cliente.credito_limite)

  const usaSaldoAFavor = lineasPago.some(l => l.metodo === 'saldo_a_favor' && l.monto > 0)
  const montoSaldoAFavorUsado = lineasPago.filter(l => l.metodo === 'saldo_a_favor').reduce((s, l) => s + l.monto, 0)
  const excedeSaldoAFavor = usaSaldoAFavor && cliente && montoSaldoAFavorUsado > Number(cliente.saldo_a_favor || 0)

  const bloqueado = carrito.length === 0 || procesando
    || (!pagoDividido && metodoPago === 'credito' && !cliente)
    || faltaEfectivo
    || (pagoDividido && (Math.abs(faltaCubrir) > 0.009 || (splitUsaCredito && !cliente)))
    || (usaSaldoAFavor && (!cliente || excedeSaldoAFavor))

  // Crédito o saldo a favor sin cliente: abre solo la sección de cliente
  useEffect(() => {
    if (mostrarCobro && !cliente && ((!pagoDividido && metodoPago === 'credito') || splitUsaCredito || usaSaldoAFavor)) setVerDatos(true)
  }, [mostrarCobro, cliente, pagoDividido, metodoPago, splitUsaCredito, usaSaldoAFavor])

  // ── Limpiar carrito: con 2 o más renglones pide confirmación (se cancela solo a los 4 s)
  const limpiarCarrito = () => {
    setCarrito([]); setCotizacionRef(null); localStorage.removeItem('pos_carrito'); cantRefs.current = {}
    setFilaCarrito(null); setConfirmarLimpiar(false); inputRef.current?.focus()
  }
  const pedirLimpiar = () => { if (carrito.length <= 1) limpiarCarrito(); else setConfirmarLimpiar(v => !v) }
  useEffect(() => {
    if (!confirmarLimpiar) return
    const t = setTimeout(() => setConfirmarLimpiar(false), 4000)
    return () => clearTimeout(t)
  }, [confirmarLimpiar])

  // ── Ventana de cobro
  const abrirCobro = (conDatos = false) => {
    if (carrito.length === 0) return
    document.activeElement?.blur?.()          // confirma la cantidad/precio que se esté editando
    setTimeout(() => {
      setError(null); setVerDatos(!!conDatos); setMostrarCobro(true)
    }, 40)
  }
  const cerrarCobro = () => {
    setMostrarCobro(false); setVerDatos(false); setError(null)
    setMetodoPago('efectivo'); setPagoDividido(false); setPagosSplit(PAGOS_INICIALES()); setMontoPago('')
    setTimeout(() => inputRef.current?.focus(), 60)
  }
  const elegirMetodo = (m) => { setPagoDividido(false); setMetodoPago(m); setError(null); cobroRef.current?.focus() }
  const activarMixto = () => {
    const ef = !pagoDividido && metodoPago === 'efectivo' && Number(montoPago) > 0 ? String(montoPago) : ''
    setPagosSplit([{ id: 1, metodo: 'efectivo', valor: ef }, { id: 2, metodo: 'tarjeta', valor: '' }])
    setPagoDividido(true); setError(null)
    setTimeout(() => document.getElementById(ef ? 'mixto-1' : 'mixto-0')?.focus(), 60)
  }
  const agregarMetodoMixto = () => {
    const libre = METODOS_MIXTO.find(m => !mixto.calc.some(l => l.metodo === m.id) && (m.id !== 'credito' || puedeCredito) && (m.id !== 'saldo_a_favor' || (cliente && Number(cliente.saldo_a_favor) > 0)))
    if (!libre) return
    setPagosSplit(prev => [...prev, { id: Date.now(), metodo: libre.id, valor: '' }])
  }
  const onKeyCobro = e => {
    const tag = e.target.tagName
    const enCampo = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'
    if (!enCampo && !e.ctrlKey && !e.metaKey && !e.altKey) {
      if (e.key === '1') { e.preventDefault(); elegirMetodo('efectivo') }
      else if (e.key === '2') { e.preventDefault(); elegirMetodo('tarjeta') }
      else if (e.key === '3') { e.preventDefault(); elegirMetodo('transferencia') }
      else if (e.key === '4' && puedeCredito) { e.preventDefault(); elegirMetodo('credito') }
      else if (e.key === '5') { e.preventDefault(); activarMixto() }
      else if (e.key === '6' && cliente && Number(cliente.saldo_a_favor) > 0) { e.preventDefault(); elegirMetodo('saldo_a_favor') }
    }
    // Enter confirma solo desde la ventana o desde los campos de monto (no desde los buscadores de cliente/entrega)
    if (e.key === 'Enter' && (e.target === e.currentTarget || e.target.dataset?.enterCobro)) {
      e.preventDefault()
      if (!bloqueado) procesarVenta()
    }
  }

  const procesarVenta = async () => {
    if (carrito.length === 0) return
    if (pagoDividido) {
      if (Math.abs(faltaCubrir) > 0.009) {
        setError(faltaCubrir > 0 ? `Faltan ${fmt(faltaCubrir)} por cubrir.` : `Los montos suman ${fmt(Math.abs(faltaCubrir))} de más.`)
        return
      }
      if (splitUsaCredito && !cliente) {
        setError('Selecciona un cliente para poder usar crédito en el pago dividido.')
        return
      }
    } else if (metodoPago === 'credito' && !cliente) {
      setError('Selecciona un cliente para ventas a crédito.')
      return
    } else if (faltaEfectivo) {
      setError(`Faltan ${fmt(total - Number(montoPago))}: el efectivo recibido no cubre el total. Usa Pago mixto si paga con otro método.`)
      return
    }
    if (usaSaldoAFavor && !cliente) {
      setError('Selecciona un cliente para poder usar su saldo a favor.')
      return
    }
    if (excedeSaldoAFavor) {
      setError(`El cliente solo tiene ${fmt(cliente.saldo_a_favor)} de saldo a favor disponible.`)
      return
    }
    setProcesando(true)
    setError(null)
    try {
      const folio = generarFolio()
      const { data: venta, error: eVenta } = await supabase
        .from('ventas')
        .insert({
          negocio_id:        NEGOCIO_ID,
          sucursal_id:       getSucursalId(),
          usuario_id:        userId,
          folio,
          subtotal:          Math.round(subtotalBruto * 100) / 100,
          descuento:         Math.round(descuentoTotal * 100) / 100,
          recargo:           Math.round(recargoTotal * 100) / 100,
          iva:               0,
          total:             Math.round(total * 100) / 100,
          estado:            'completada',
          contacto_id:       contacto?.id || null,
          cliente_id:        cliente?.id || null,
          direccion_entrega: contacto?.direccion || null,
        })
        .select().single()
      if (eVenta) throw new Error(eVenta.message)

      const items = carrito.map(i => {
        const descUnit = i.precio * (i.descuento / 100)
        return {
          venta_id:        venta.id,
          producto_id:     i.esServicio ? null : i.id,
          nombre_producto: i.nombre,
          cantidad:        i.cantidad,
          precio_unitario: i.precio,
          costo_unitario:  Math.round((i.costo / (i.factor || 1)) * 100) / 100,
          peso_unitario:   i.esServicio ? 0 : (i.peso || 0),
          descuento:       Math.round(descUnit * i.cantidad * 100) / 100,
          tasa_iva:        0,
          subtotal:        Math.round((i.precio - descUnit) * i.cantidad * 100) / 100,
        }
      })
      const { error: eItems } = await supabase.from('venta_items').insert(items)
      if (eItems) throw new Error(eItems.message)

      const pagosAGuardar = pagoDividido
        ? mixto.calc.filter(p => p.monto > 0).map(p => ({ venta_id: venta.id, metodo: p.metodo, monto: Math.round(p.monto * 100) / 100 }))
        : [{ venta_id: venta.id, metodo: metodoPago, monto: Math.round(total * 100) / 100 }]
      const { error: ePago } = await supabase.from('pagos').insert(pagosAGuardar)
      if (ePago) throw new Error(ePago.message)

      if (cotizacionRef?.id) {
        // Si falla no se cancela la venta ya cobrada; la cotización simplemente queda vigente
        try { await marcarConvertida(cotizacionRef.id, venta.id) } catch { /* ignorar */ }
        setCotizacionRef(null)
      }
      setVentaExitosa({ folio, total, cambio: cambioFinal, contacto, cliente, pagos: pagosAGuardar, items: [...carrito], descItems, descuentoTotal, recargoTotal })
      setCarrito([]); localStorage.removeItem('pos_carrito')
      setDescuentoGlobal(0); setMontoPago('')
      setContacto(null); setBusqContacto(''); setCliente(null); setBusqCliente(''); setMetodoPago('efectivo')
      setPagoDividido(false); setPagosSplit(PAGOS_INICIALES())
      setMostrarCobro(false); setVerDatos(false)
      ;['pos_metodo_pago', 'pos_pago_dividido', 'pos_pagos_split'].forEach(k => localStorage.removeItem(k))
      setCreandoContacto(false)
      setMostrarFlete(false)
      setFilaCarrito(null)
      cantRefs.current = {}
    } catch (err) {
      setError(err.message)
    } finally {
      setProcesando(false)
    }
  }

  const nuevaVenta = () => {
    setMetodoPago('efectivo'); setPagoDividido(false); setPagosSplit(PAGOS_INICIALES()); setMontoPago('')
    setVentaExitosa(null)
    setTimeout(() => inputRef.current?.focus(), 100)
  }

  if (ventaExitosa) {
    return <TicketVenta venta={ventaExitosa} onNueva={nuevaVenta} />
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem', height: 'calc(100vh - 28px)' }}>

      {/* Panel izquierdo */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem', overflow: 'hidden', flex: 1, minHeight: 0 }}>

        {/* Banner: el carrito viene de una cotización */}
        {cotizacionRef && (
          <div style={{ background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: '10px', padding: '10px 14px', fontSize: '13px', color: '#1e3a8a' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
              <b>📋 Cobrando cotización {cotizacionRef.folio}</b>
              <button onClick={() => setCotizacionRef(null)} title="Desvincular (la cotización seguirá vigente)"
                style={{ border: 'none', background: 'none', cursor: 'pointer', color: '#1e3a8a', fontSize: '12px', textDecoration: 'underline' }}>Desvincular</button>
            </div>
            {(cotizacionRef.avisos || []).length > 0 && (
              <ul style={{ margin: '6px 0 0', paddingLeft: '18px', color: '#92400e' }}>
                {cotizacionRef.avisos.map((a, i) => (
                  <li key={i}>{a.faltante
                    ? `${a.nombre}: ya no está en el catálogo`
                    : `${a.nombre}: cotizado a ${fmt(a.cotizado)}, hoy el precio es ${fmt(a.actual)} (se respeta lo cotizado)`}</li>
                ))}
              </ul>
            )}
          </div>
        )}

        {/* Búsqueda */}
        <div style={{ background: 'white', borderRadius: '10px', border: '1px solid #e0e0e0', padding: '8px 10px', position: 'relative' }}>
          <div style={{ display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap' }}>
          <input
            ref={inputRef}
            type="text"
            placeholder="🔍 Buscar producto — ↑↓ navegar · Enter seleccionar · Esc limpiar"
            value={busqueda}
            onChange={e => { setBusqueda(e.target.value); setSeleccionado(-1); setMostrarEspera(false) }}
            onKeyDown={handleKeyDown}
            style={{ flex: 1, minWidth: '220px', padding: '10px 14px', borderRadius: '8px', border: '1px solid #ddd', fontSize: '14px', boxSizing: 'border-box', outline: 'none' }}
          />
          {/* Botones espera */}
          <>
            <button onClick={ponerEnEspera} disabled={carrito.length === 0} style={{
              padding: '9px 11px', whiteSpace: 'nowrap', borderRadius: '6px', fontSize: '13px', fontWeight: '600',
              background: carrito.length > 0 ? '#534AB7' : '#e0e0e0',
              color: carrito.length > 0 ? 'white' : '#aaa',
              border: 'none', cursor: carrito.length > 0 ? 'pointer' : 'not-allowed'
            }}>⏸ Espera</button>
            {enEspera.length > 0 && (
              <button onClick={() => setMostrarEspera(!mostrarEspera)} style={{
                padding: '9px 11px', whiteSpace: 'nowrap', borderRadius: '6px', fontSize: '13px', fontWeight: '600',
                background: mostrarEspera ? '#1a1a2e' : '#1D9E75',
                color: 'white', border: 'none', cursor: 'pointer'
              }}>📋 Espera ({enEspera.length})</button>
            )}
            <button onClick={() => setMostrarCotiz(v => !v)} style={{
              padding: '9px 11px', whiteSpace: 'nowrap', borderRadius: '6px', fontSize: '13px', fontWeight: '600',
              background: mostrarCotiz ? '#1a1a2e' : '#f97316',
              color: 'white', border: 'none', cursor: 'pointer'
            }}>📄 Cotizaciones</button>
            <button onClick={() => setMostrarFlete(!mostrarFlete)} style={{
              padding: '9px 11px', whiteSpace: 'nowrap', borderRadius: '6px', fontSize: '13px', fontWeight: '600',
              background: mostrarFlete ? '#1a1a2e' : '#0C447C',
              color: 'white', border: 'none', cursor: 'pointer'
            }}>🚚 Flete</button>
            {puedeCrear && <button onClick={abrirProductoNuevo} style={{
              padding: '9px 11px', whiteSpace: 'nowrap', borderRadius: '6px', fontSize: '13px', fontWeight: '600',
              background: mostrarProdNuevo ? '#1a1a2e' : '#166534',
              color: 'white', border: 'none', cursor: 'pointer'
            }}>➕ Nuevo</button>}
          </>
          </div>

          {/* Alta rápida de producto fuera de catálogo */}
          {mostrarProdNuevo && (() => {
            const pv = parseFloat(prodNuevo.precio) || 0
            const co = parseFloat(prodNuevo.costo) || 0
            const margen = pv > 0 && co > 0 ? ((pv - co) / pv) * 100 : null
            const valido = prodNuevo.nombre.trim() && pv > 0
            const inp = { width: '100%', padding: '6px 8px', borderRadius: '6px', border: '1px solid #ddd', fontSize: '13px', boxSizing: 'border-box' }
            const lbl = { fontSize: '11px', color: '#666', fontWeight: '600', display: 'block', marginBottom: '2px' }
            const enter = e => { if (e.key === 'Enter') { e.preventDefault(); guardarProductoNuevo() } else if (e.key === 'Escape') cerrarProductoNuevo() }
            return (
              <div style={{ marginTop: '8px', padding: '10px', borderRadius: '8px', background: '#f0fdf4', border: '1px solid #bbf7d0' }}>
                <p style={{ margin: '0 0 8px', fontSize: '12px', color: '#166534', fontWeight: '700' }}>PRODUCTO NUEVO — precios con IVA incluido</p>
                <label style={lbl}>Nombre</label>
                <input type="text" value={prodNuevo.nombre} autoFocus onKeyDown={enter}
                  onChange={e => setProdNuevo(p => ({ ...p, nombre: e.target.value }))}
                  style={{ ...inp, marginBottom: '6px' }} />
                <div style={{ display: 'flex', gap: '8px', marginBottom: '6px' }}>
                  <div style={{ flex: 1 }}>
                    <label style={lbl}>Precio de venta</label>
                    <input type="number" min="0" step="0.01" value={prodNuevo.precio} onKeyDown={enter} onFocus={e => e.target.select()}
                      onChange={e => setProdNuevo(p => ({ ...p, precio: e.target.value }))} style={inp} />
                  </div>
                  <div style={{ flex: 1 }}>
                    <label style={lbl}>Precio de compra</label>
                    <input type="number" min="0" step="0.01" value={prodNuevo.costo} onKeyDown={enter} onFocus={e => e.target.select()}
                      onChange={e => setProdNuevo(p => ({ ...p, costo: e.target.value }))} style={inp} />
                  </div>
                  <div style={{ flex: 1 }}>
                    <label style={lbl}>Existencia (opc.)</label>
                    <input type="number" min="0" step="any" value={prodNuevo.existencia} onKeyDown={enter} onFocus={e => e.target.select()}
                      onChange={e => setProdNuevo(p => ({ ...p, existencia: e.target.value }))} style={inp} />
                  </div>
                  <div style={{ flex: 1 }}>
                    <label style={lbl}>Peso kg/unidad</label>
                    <input type="number" min="0" step="any" value={prodNuevo.peso} onKeyDown={enter} onFocus={e => e.target.select()}
                      onChange={e => setProdNuevo(p => ({ ...p, peso: e.target.value }))} style={inp} />
                  </div>
                </div>
                {verCostos && margen !== null && (
                  <p style={{ margin: '0 0 8px', fontSize: '12px', fontWeight: '600', color: margen < 0 ? '#e53e3e' : margen < 10 ? '#BA7517' : '#166534' }}>
                    Margen: {margen.toFixed(1)}% · Utilidad {fmt(pv - co)} por unidad
                  </p>
                )}
                {prodNuevoError && <p style={{ margin: '0 0 8px', fontSize: '12px', color: '#e53e3e' }}>{prodNuevoError}</p>}
                <div style={{ display: 'flex', gap: '8px' }}>
                  <button onClick={guardarProductoNuevo} disabled={!valido || guardandoProd} style={{
                    flex: 1, padding: '8px', borderRadius: '6px', border: 'none', fontSize: '13px', fontWeight: '600',
                    background: valido && !guardandoProd ? '#166534' : '#e0e0e0',
                    color: valido && !guardandoProd ? 'white' : '#aaa',
                    cursor: valido && !guardandoProd ? 'pointer' : 'not-allowed'
                  }}>{guardandoProd ? 'Guardando...' : 'Guardar y agregar al carrito'}</button>
                  <button onClick={cerrarProductoNuevo} style={{
                    padding: '8px 14px', borderRadius: '6px', border: '1px solid #ddd', background: 'white', fontSize: '13px', cursor: 'pointer'
                  }}>Cancelar</button>
                </div>
              </div>
            )
          })()}

          {/* Mini-formulario de flete/servicio */}
          {mostrarFlete && (
            <div style={{ marginTop: '8px', padding: '10px', borderRadius: '8px', background: '#fafafa', border: '1px solid #e0e0e0' }}>
              <input type="text" placeholder="Descripción" value={nuevoFlete.descripcion}
                onChange={e => setNuevoFlete(prev => ({ ...prev, descripcion: e.target.value }))}
                style={{ width: '100%', padding: '6px 8px', borderRadius: '6px', border: '1px solid #ddd', fontSize: '13px', boxSizing: 'border-box', marginBottom: '6px' }}
              />
              <input type="number" placeholder="Monto" value={nuevoFlete.monto} autoFocus
                onChange={e => setNuevoFlete(prev => ({ ...prev, monto: e.target.value }))}
                onKeyDown={e => { if (e.key === 'Enter') agregarFlete() }}
                style={{ width: '100%', padding: '6px 8px', borderRadius: '6px', border: '1px solid #ddd', fontSize: '13px', boxSizing: 'border-box', marginBottom: '8px' }}
              />
              <div style={{ display: 'flex', gap: '8px' }}>
                <button onClick={agregarFlete} disabled={!nuevoFlete.monto || parseFloat(nuevoFlete.monto) <= 0} style={{
                  flex: 1, padding: '8px', borderRadius: '6px', border: 'none', fontSize: '13px', fontWeight: '600',
                  background: parseFloat(nuevoFlete.monto) > 0 ? '#0C447C' : '#e0e0e0',
                  color: parseFloat(nuevoFlete.monto) > 0 ? 'white' : '#aaa',
                  cursor: parseFloat(nuevoFlete.monto) > 0 ? 'pointer' : 'not-allowed'
                }}>+ Agregar al carrito</button>
                <button onClick={() => setMostrarFlete(false)} style={{
                  padding: '8px 14px', borderRadius: '6px', border: '1px solid #ddd', background: 'white', fontSize: '13px', cursor: 'pointer'
                }}>Cancelar</button>
              </div>
            </div>
          )}

          {/* Panel ventas en espera */}
          {mostrarCotiz && (
            <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, background: 'white', border: '1px solid #e0e0e0', borderRadius: '8px', boxShadow: '0 4px 12px rgba(0,0,0,0.12)', zIndex: 200, marginTop: '4px', padding: '12px' }}>
              <p style={{ margin: '0 0 8px', fontSize: '12px', color: '#888', fontWeight: '600' }}>COTIZACIONES VIGENTES — clic para cobrar</p>
              <input autoFocus value={qCotiz} onChange={e => setQCotiz(e.target.value)} onKeyDown={e => { if (e.key === 'Escape') setMostrarCotiz(false) }}
                placeholder="Buscar por folio o cliente..."
                style={{ width: '100%', padding: '8px 10px', borderRadius: '6px', border: '1px solid #ddd', fontSize: '13px', boxSizing: 'border-box', marginBottom: '8px' }} />
              {puedeCobrarOtras && sucursales.length > 1 && (
                <label style={{ display: 'block', fontSize: '12px', color: '#555', marginBottom: '8px' }}>
                  <input type="checkbox" checked={cotTodas} onChange={e => setCotTodas(e.target.checked)} /> Incluir cotizaciones de otras sucursales
                </label>
              )}
              {cargandoCotiz && <p style={{ margin: 0, fontSize: '12px', color: '#888' }}>Buscando...</p>}
              {!cargandoCotiz && cotizLista.length === 0 && <p style={{ margin: 0, fontSize: '13px', color: '#aaa' }}>No hay cotizaciones vigentes</p>}
              {cotizLista.map(c => (
                <div key={c.id} onClick={() => abrirCotizacion(c)}
                  style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 10px', borderRadius: '6px', cursor: 'pointer', borderBottom: '1px solid #f0f0f0', fontSize: '13px' }}
                  onMouseEnter={e => e.currentTarget.style.background = '#fff7ed'} onMouseLeave={e => e.currentTarget.style.background = 'white'}>
                  <span><b>{c.folio}</b>{c.sucursal_id !== getSucursalId() && <span style={{ marginLeft: '6px', fontSize: '11px', fontWeight: '600', color: '#0C447C', background: '#e8f1fb', padding: '1px 7px', borderRadius: '10px' }}>{nomSuc(c.sucursal_id)}</span>} · {c.nombre_cliente || 'Público en general'}{c.es_envio ? ' 🚚' : ''}</span>
                  <b style={{ color: '#f97316' }}>{fmt(c.total)}</b>
                </div>
              ))}
            </div>
          )}

          {mostrarEspera && enEspera.length > 0 && (
            <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, background: 'white', border: '1px solid #e0e0e0', borderRadius: '8px', boxShadow: '0 4px 12px rgba(0,0,0,0.12)', zIndex: 200, marginTop: '4px', padding: '12px' }}>
              <p style={{ margin: '0 0 10px', fontSize: '12px', color: '#888', fontWeight: '600' }}>VENTAS EN ESPERA — clic para recuperar</p>
              {enEspera.map(e => (
                <div key={e.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px', borderRadius: '8px', border: '1px solid #e0e0e0', marginBottom: '8px' }}
                  onMouseEnter={el => el.currentTarget.style.background = '#f9f9f9'}
                  onMouseLeave={el => el.currentTarget.style.background = 'white'}
                >
                  <div onClick={() => recuperarEspera(e)} style={{ flex: 1, cursor: 'pointer' }}>
                    <p style={{ margin: 0, fontSize: '13px', fontWeight: '600' }}>🕐 {e.hora} — {e.carrito.length} producto{e.carrito.length > 1 ? 's' : ''}</p>
                    <p style={{ margin: '2px 0 0', fontSize: '11px', color: '#888' }}>{e.carrito.slice(0, 2).map(i => i.nombre).join(', ')}{e.carrito.length > 2 ? '...' : ''}</p>
                    {e.contacto && <p style={{ margin: '2px 0 0', fontSize: '11px', color: '#534AB7' }}>📍 {e.contacto.nombre}</p>}
                    {e.cliente && <p style={{ margin: '2px 0 0', fontSize: '11px', color: '#0C447C' }}>🧾 {e.cliente.nombre}</p>}
                    <p style={{ margin: '2px 0 0', fontSize: '12px', fontWeight: '700', color: '#f97316' }}>
                      {fmt(Math.round(e.carrito.reduce((s, i) => s + i.precio * i.cantidad * (1 - i.descuento / 100), 0) * 100) / 100)}
                    </p>
                  </div>
                  <button onClick={() => eliminarEspera(e.id)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#e53e3e', fontSize: '18px', marginLeft: '8px' }}>✕</button>
                </div>
              ))}
            </div>
          )}

          {/* Resultados búsqueda */}
          {(resultados.length > 0 || buscando || busqueda.trim()) && (
            <div style={{ position: 'absolute', top: '100%', left: '10px', right: '10px', background: 'white', border: '1px solid #e0e0e0', borderRadius: '8px', boxShadow: '0 4px 12px rgba(0,0,0,0.12)', zIndex: 100, marginTop: '4px' }}>
              {buscando && <p style={{ padding: '1rem', color: '#888', margin: 0 }}>Buscando...</p>}
              {resultados.map((p, idx) => (
                <div key={p.id}
                  onClick={() => agregarProducto(p)}
                  onMouseEnter={() => setSeleccionado(idx)}
                  onMouseLeave={() => setSeleccionado(-1)}
                  style={{
                    padding: '10px 1rem', cursor: 'pointer', borderBottom: '1px solid #f0f0f0',
                    display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                    background: idx === seleccionado ? '#fff7ed' : 'white',
                    borderLeft: idx === seleccionado ? '3px solid #f97316' : '3px solid transparent',
                  }}
                >
                  <div>
                    <p style={{ margin: 0, fontSize: '14px', fontWeight: '600', color: '#1a1a2e' }}>{p.nombre}</p>
                    <p style={{ margin: 0, fontSize: '12px', color: '#888' }}>{p.clave}{p.codigo_barras ? ` · ${p.codigo_barras}` : ''}</p>
                    <p style={{ margin: 0, fontSize: '12px', color: '#0C447C' }}>{textoExistencias(p, sucursales, getSucursalId(), verOtras)}</p>
                  </div>
                  <p style={{ margin: 0, fontSize: '15px', fontWeight: '700', color: '#f97316' }}>{fmt(Math.round(p.precio_venta * 1.16 * 100) / 100)}</p>
                </div>
              ))}
              {puedeCrear && !buscando && busqueda.trim() && (
                <div onClick={abrirProductoNuevo}
                  style={{ padding: '10px 1rem', cursor: 'pointer', background: '#f0fdf4', color: '#166534', fontSize: '13px', fontWeight: '600', borderRadius: '0 0 8px 8px' }}>
                  {resultados.length === 0 ? 'Sin resultados — ' : ''}➕ Crear producto nuevo «{busqueda.trim()}»
                </div>
              )}
            </div>
          )}
        </div>

        {/* Carrito */}
        <div style={{ background: 'white', borderRadius: '10px', border: '1px solid #e0e0e0', flex: 1, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
          {carrito.length === 0 ? (
            <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <p style={{ color: '#ccc', fontSize: '14px' }}>Busca un producto para agregar al carrito</p>
            </div>
          ) : (
            <div style={{ flex: 1, overflowY: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead style={{ position: 'sticky', top: 0, background: '#f9f9f9' }}>
                  <tr>
                    <th style={th}>Producto</th>
                    <th style={{ ...th, textAlign: 'center', width: '110px' }}>Cant.</th>
                    <th style={{ ...th, textAlign: 'right', width: '70px' }}>Exist.</th>
                    <th style={{ ...th, textAlign: 'right', width: '100px' }}>Precio</th>
                    <th style={{ ...th, textAlign: 'center', width: '95px' }}>Desc%</th>
                    <th style={{ ...th, textAlign: 'right', width: '110px' }}>Subtotal</th>
                    <th style={{ ...th, width: '40px', padding: '4px', textAlign: 'center', position: 'relative' }}>
                      <button onClick={pedirLimpiar} title="Limpiar todo el carrito" tabIndex={-1}
                        style={{ border: 'none', background: confirmarLimpiar ? '#fee2e2' : 'transparent', borderRadius: '6px', cursor: 'pointer', fontSize: '16px', padding: '4px 6px' }}>🗑</button>
                      {confirmarLimpiar && (
                        <div style={{ position: 'absolute', top: '100%', right: 0, zIndex: 60, background: 'white', border: '1px solid #fca5a5', borderRadius: '10px', boxShadow: '0 6px 20px rgba(0,0,0,0.18)', padding: '10px 12px', width: '220px', textAlign: 'left' }}>
                          <p style={{ margin: '0 0 8px', fontSize: '13px', fontWeight: '700', color: '#7f1d1d' }}>¿Borrar toda la venta?</p>
                          <div style={{ display: 'flex', gap: '6px' }}>
                            <button onClick={limpiarCarrito} style={{ flex: 1, padding: '7px', borderRadius: '6px', border: 'none', background: '#dc2626', color: 'white', fontWeight: '700', fontSize: '12px', cursor: 'pointer' }}>Sí, borrar</button>
                            <button onClick={() => setConfirmarLimpiar(false)} style={{ flex: 1, padding: '7px', borderRadius: '6px', border: '1px solid #ddd', background: 'white', fontWeight: '600', fontSize: '12px', cursor: 'pointer' }}>No</button>
                          </div>
                        </div>
                      )}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {carrito.map(item => {
                    const subtotalItem = Math.round(item.precio * item.cantidad * (1 - item.descuento / 100) * 100) / 100
                    const marcada = filaCarrito === item.id
                    return (
                      <tr key={item.id}
                        onClick={() => setFilaCarrito(marcada ? null : item.id)}
                        style={{ borderTop: '1px solid #f0f0f0', cursor: 'pointer', ...(() => {
                        const costoUnit   = (item.costo / (item.factor || 1)) * IVA_COSTO
                        const precioFinal = item.precio * (1 - item.descuento / 100)
                        const margen      = precioFinal > 0 ? (precioFinal - costoUnit) / precioFinal * 100 : 0
                      const margenStyle = !verCostos ? {} : margen < 0
                      ? { background: '#ffe4e4', borderLeft: '4px solid #e53e3e' }
                      : margen < 10
                      ? { background: '#fef3c7', borderLeft: '4px solid #BA7517' }
                      : {}
                      return marcada ? { ...margenStyle, boxShadow: 'inset 0 0 0 2px #534AB7' } : margenStyle
                      })() }}>
                        <td style={td}>
                          <p style={{ margin: 0, fontSize: '13px', fontWeight: '600' }}>{item.esServicio && '🚚 '}{item.nombre}</p>
                          <p style={{ margin: 0, fontSize: '11px', color: '#888' }}>
                            {item.clave && <span style={{ color: '#534AB7', fontWeight: '600' }}>{item.clave}</span>}
                            {item.clave_alterna && item.clave_alterna !== item.clave && <span style={{ color: '#1D9E75', fontWeight: '600' }}> · {item.clave_alterna}</span>}
                            {!item.esServicio && item.peso > 0 && <span style={{ color: '#666' }}> · ⚖ {fmtKg(item.peso * item.cantidad)} kg</span>}
                          </p>
                        </td>
                        <td style={{ ...td, textAlign: 'center' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '4px', justifyContent: 'center' }}>
                            <button onClick={() => {
                              const nueva = Math.max(0.001, parseFloat((item.cantidad - 1).toFixed(3)))
                              actualizarCantidad(item.id, nueva)
                              if (cantRefs.current[item.id]) cantRefs.current[item.id].value = nueva
                            }} style={{ width: '24px', height: '24px', borderRadius: '4px', border: '1px solid #ddd', background: '#f5f5f5', cursor: 'pointer', fontSize: '14px', lineHeight: 1, padding: 0 }}>−</button>
                            <input
                              ref={el => cantRefs.current[item.id] = el}
                              type="text"
                              defaultValue={item.cantidad}
                              onBlur={e => {
                                const val = parseFloat(e.target.value.replace(',', '.'))
                                if (!isNaN(val) && val > 0) actualizarCantidad(item.id, val)
                                else e.target.value = item.cantidad
                              }}
                              onKeyDown={e => {
                                if (e.key === 'Enter') {
                                  e.preventDefault()
                                  const val = parseFloat(e.target.value.replace(',', '.'))
                                  if (!isNaN(val) && val > 0) actualizarCantidad(item.id, val)
                                  inputRef.current?.focus()
                                }
                              }}
                              onFocus={e => e.target.select()}
                              style={{ width: '50px', padding: '4px', borderRadius: '6px', border: '1px solid #ddd', textAlign: 'center', fontSize: '13px' }}
                            />
                            <button onClick={() => {
                              const nueva = parseFloat((item.cantidad + 1).toFixed(3))
                              actualizarCantidad(item.id, nueva)
                              if (cantRefs.current[item.id]) cantRefs.current[item.id].value = nueva
                            }} style={{ width: '24px', height: '24px', borderRadius: '4px', border: '1px solid #ddd', background: '#f5f5f5', cursor: 'pointer', fontSize: '14px', lineHeight: 1, padding: 0 }}>+</button>
                          </div>
                        </td>
                        <td style={{ ...td, textAlign: 'right', fontSize: '12px', fontWeight: '600',
                          color: item.esServicio ? '#aaa' : item.existencia <= 0 ? '#e53e3e' : item.existencia < item.cantidad ? '#BA7517' : '#1D9E75' }}>
                          {item.esServicio ? '—' : item.existencia}
                        </td>
                        <td style={{ ...td, textAlign: 'right' }}>
                          <input
                            key={(Math.round(item.precio * (1 - item.descuento / 100) * 100) / 100).toFixed(2)}
                            type="text"
                            defaultValue={(Math.round(item.precio * (1 - item.descuento / 100) * 100) / 100).toFixed(2)}
                            onBlur={e => {
                              const val = parseFloat(e.target.value.replace(/[$,]/g, ''))
                              const precioActual = Math.round(item.precio * (1 - item.descuento / 100) * 100) / 100
                              if (!isNaN(val) && val > 0 && Math.abs(val - precioActual) > 0.005) {
                                const descuento = Math.round((1 - val / item.precio) * 1000000) / 10000
                                actualizarDescuento(item.id, descuento)
                                e.target.value = val.toFixed(2)
                              } else {
                                e.target.value = precioActual.toFixed(2)
                              }
                            }}
                            onKeyDown={e => {
                              if (e.key === 'Enter') { e.preventDefault(); inputRef.current?.focus() }
                            }}
                            onFocus={e => e.target.select()}
                            style={{ width: '85px', padding: '4px 6px', borderRadius: '6px', border: '1px solid #ddd', textAlign: 'right', fontSize: '13px' }}
                          />
                        </td>
                        <td style={{ ...td, textAlign: 'center' }}>
                          <input type="number" min="-1000" max="100" step="1" value={item.descuento}
                            title="Negativo = recargo (ej. flete o precio foráneo)"
                            onChange={e => actualizarDescuento(item.id, parseFloat(e.target.value) || 0)}
                            onKeyDown={e => {
                              if (e.key === 'Enter') { e.preventDefault(); inputRef.current?.focus() }
                              else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); e.target.blur() }
                            }}
                            onFocus={e => e.target.select()}
                            onWheel={e => e.target.blur()}
                            style={{ width: '55px', padding: '4px 6px', borderRadius: '6px', border: '1px solid #ddd', textAlign: 'center', fontSize: '13px' }}
                          />
                          {item.descuento !== 0 && (
                            <p style={{ margin: '3px 0 0', fontSize: '11px', fontWeight: '600', color: item.descuento > 0 ? '#e53e3e' : '#0C447C', whiteSpace: 'nowrap' }}>
                              → {fmt(Math.round(item.precio * (1 - item.descuento / 100) * 100) / 100)} c/u
                            </p>
                          )}
                        </td>
                        <td style={{ ...td, textAlign: 'right' }}>
                          <input
                            type="text"
                            ref={el => {
                              if (el && el !== document.activeElement) {
                                el.value = subtotalItem.toFixed(2)
                              }
                            }}
                            defaultValue={subtotalItem.toFixed(2)}
                            onBlur={e => {
                              const val = parseFloat(e.target.value.replace(/[$,]/g, ''))
                              if (!isNaN(val) && val > 0 && Math.abs(val - subtotalItem) > 0.005) {
                                const nuevaCantidad = val / item.precio
                                actualizarCantidad(item.id, nuevaCantidad)
                                if (cantRefs.current[item.id]) {
                                  cantRefs.current[item.id].value = Number.isInteger(nuevaCantidad) 
                                    ? nuevaCantidad 
                                    : nuevaCantidad.toFixed(3)
                                }
                              } else {
                                e.target.value = subtotalItem.toFixed(2)
                              }
                            }}
                            onKeyDown={e => {
                              if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); inputRef.current?.focus() }
                            }}
                            onFocus={e => e.target.select()}
                            style={{ width: '90px', padding: '4px 6px', borderRadius: '6px', border: '1px solid #f97316', textAlign: 'right', fontSize: '13px', fontWeight: '600', color: '#f97316' }}
                          />
                        </td>
                        <td style={{ ...td, textAlign: 'center' }}>
                          <button onClick={() => quitarProducto(item.id)}
                            style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#e53e3e', fontSize: '16px' }}>✕</button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Barra inferior: siempre visible */}
      <div style={{ background: 'white', border: '1px solid #e0e0e0', borderRadius: '10px', padding: '10px 14px', display: 'flex', alignItems: 'center', gap: '14px', flexWrap: 'wrap', flexShrink: 0 }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', fontSize: '13px', color: '#555', minWidth: '150px' }}>
          <span><b>{carrito.length}</b> artículo{carrito.length === 1 ? '' : 's'} · <b>{fmtNum(piezas)}</b> pza{piezas === 1 ? '' : 's'}</span>
          {pesoTotal > 0 && <span>⚖ Peso total: <b>{fmtKg(pesoTotal)} kg</b></span>}
          {verCostos && carrito.length > 0 && (
            <span style={{ color: margenTotal < 0 ? '#e53e3e' : margenTotal < 10 ? '#BA7517' : '#166534' }}>Margen: <b>{margenTotal.toFixed(1)}%</b> · {fmt(utilidadTotal)}</span>
          )}
        </div>
        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
          {contacto && <button onClick={() => abrirCobro(true)} style={chip('#534AB7', '#f1effd')}>📦 {contacto.nombre}</button>}
          {cliente && <button onClick={() => abrirCobro(true)} style={chip('#0C447C', '#e8f1fb')}>🧾 {cliente.nombre}</button>}
        </div>
        <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', color: '#888' }} title="Aplica el mismo % a TODOS los productos del carrito — sobreescribe los descuentos/recargos individuales">
            Desc. global %
            <input type="number" min="0" max={MAXD} step="1" value={descuentoGlobal} disabled={MAXD === 0}
              onChange={e => {
                let val = parseFloat(e.target.value) || 0
                if (val > MAXD) { topeDesc(); val = MAXD }
                setDescuentoGlobal(val)
                setCarrito(prev => prev.map(i => ({ ...i, descuento: val })))
              }}
              onFocus={e => e.target.select()}
              onWheel={e => e.target.blur()}
              onKeyDown={e => { if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); e.target.blur() } }}
              style={{ width: '56px', padding: '4px 6px', borderRadius: '6px', border: '1px solid #ddd', textAlign: 'center', fontSize: '13px' }} />
          </label>
          {avisoDesc && <span style={{ fontSize: '12px', fontWeight: '700', color: '#b91c1c', background: '#fdecec', padding: '4px 8px', borderRadius: '6px' }}>{avisoDesc}</span>}
          {descuentoTotal > 0 && <span style={{ fontSize: '13px', color: '#e53e3e' }}>Desc. -{fmt(descuentoTotal)}</span>}
          {recargoTotal > 0 && <span style={{ fontSize: '13px', color: '#0C447C' }}>Recargo +{fmt(recargoTotal)}</span>}
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <span style={{ fontSize: '14px', fontWeight: '700', color: '#555' }}>Total</span>
            <input
              ref={totalRef}
              type="text"
              defaultValue={total.toFixed(2)}
              readOnly={!totalEditable}
              onDoubleClick={() => { setTotalEditable(true); setTimeout(() => totalRef.current?.select(), 50) }}
              onBlur={e => {
                setTotalEditable(false)
                const val = parseFloat(e.target.value.replace(/[$,]/g, ''))
                if (!isNaN(val) && val > 0 && Math.abs(val - total) > 0.005 && subtotalBruto > 0) {
                  const pedido = Math.max(0, (1 - val / subtotalBruto) * 100)
                  if (pedido > MAXD) topeDesc()
                  const pct = Math.round(Math.min(MAXD, pedido) * 10000) / 10000
                  setDescuentoGlobal(pct)
                  setCarrito(prev => prev.map(i => ({ ...i, descuento: pct })))
                  e.target.value = (pedido > MAXD ? subtotalBruto * (1 - pct / 100) : val).toFixed(2)
                } else {
                  e.target.value = total.toFixed(2)
                }
              }}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); e.target.blur() } }}
              onFocus={e => e.target.select()}
              title="Doble clic para editar el total (se convierte en descuento)"
              style={{
                width: '150px', padding: '4px 8px', borderRadius: '6px',
                border: `2px solid ${totalEditable ? '#f97316' : '#e0e0e0'}`,
                textAlign: 'right', fontSize: '22px', fontWeight: '700',
                color: '#f97316', outline: 'none',
                cursor: totalEditable ? 'text' : 'pointer',
                background: totalEditable ? 'white' : '#fafafa',
              }}
            />
          </div>
          <button onClick={() => abrirCobro(false)} disabled={carrito.length === 0} style={{
            padding: '12px 22px', borderRadius: '10px', fontSize: '17px', fontWeight: '700', border: 'none',
            background: carrito.length > 0 ? '#f97316' : '#e0e0e0', color: carrito.length > 0 ? 'white' : '#aaa',
            cursor: carrito.length > 0 ? 'pointer' : 'not-allowed',
          }}>💰 Cobrar (F12)</button>
        </div>
      </div>

      {/* Ventana de cobro (F12) */}
      {mostrarCobro && (
        <div onMouseDown={e => { if (e.target === e.currentTarget) cerrarCobro() }}
          style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.45)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem' }}>
          <div ref={cobroRef} tabIndex={-1} onKeyDown={onKeyCobro}
            style={{ background: 'white', borderRadius: '14px', width: 'min(660px, 100%)', maxHeight: '94vh', overflowY: 'auto', outline: 'none', padding: '1.25rem', boxShadow: '0 20px 60px rgba(0,0,0,0.35)' }}>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
              <h3 style={{ margin: 0, fontSize: '18px', color: '#1a1a2e' }}>Cobrar venta</h3>
              <button onClick={cerrarCobro} tabIndex={-1} title="Volver a la venta (Esc)"
                style={{ border: 'none', background: '#f3f4f6', borderRadius: '8px', padding: '6px 12px', cursor: 'pointer', fontSize: '13px', color: '#555' }}>✕ Esc</button>
            </div>

            {/* Resumen */}
            <div style={{ background: '#fafafa', border: '1px solid #eee', borderRadius: '10px', padding: '10px 14px', marginBottom: '12px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13px', color: '#666' }}>
                <span>{carrito.length} artículo{carrito.length === 1 ? '' : 's'} · {fmtNum(piezas)} pza{piezas === 1 ? '' : 's'}{pesoTotal > 0 ? ` · ⚖ ${fmtKg(pesoTotal)} kg` : ''}</span>
                <span>Subtotal {fmt(subtotalBruto)}</span>
              </div>
              {descuentoTotal > 0 && <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13px', color: '#e53e3e' }}><span>Descuento</span><span>-{fmt(descuentoTotal)}</span></div>}
              {recargoTotal > 0 && <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13px', color: '#0C447C' }}><span>Recargo (foránea/flete)</span><span>+{fmt(recargoTotal)}</span></div>}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginTop: '4px' }}>
                <span style={{ fontSize: '15px', fontWeight: '700' }}>TOTAL</span>
                <span style={{ fontSize: '30px', fontWeight: '800', color: '#f97316' }}>{fmt(total)}</span>
              </div>
            </div>

            {/* Métodos de pago */}
            <p style={{ margin: '0 0 6px', fontSize: '12px', color: '#888', fontWeight: '600' }}>MÉTODO DE PAGO <span style={{ fontWeight: 400 }}>— teclas 1 a 5</span></p>
            <div style={{ display: 'flex', gap: '6px', marginBottom: '10px', flexWrap: 'wrap' }}>
              {[
                { id: 'efectivo',      label: '1 · 💵 Efectivo' },
                { id: 'tarjeta',       label: '2 · 💳 Tarjeta' },
                { id: 'transferencia', label: '3 · 🏦 Transf.' },
                ...(puedeCredito ? [{ id: 'credito', label: '4 · 📋 Crédito' }] : []),
                { id: 'mixto',         label: '5 · 🔀 Mixto' },
                ...(cliente && Number(cliente.saldo_a_favor) > 0 ? [{ id: 'saldo_a_favor', label: '6 · 💰 Saldo a favor' }] : []),
              ].map(m => {
                const activo = m.id === 'mixto' ? pagoDividido : (!pagoDividido && metodoPago === m.id)
                return (
                  <button key={m.id} tabIndex={-1} onClick={() => m.id === 'mixto' ? activarMixto() : elegirMetodo(m.id)} style={{
                    flex: '1 1 auto', padding: '10px 8px', borderRadius: '8px', fontSize: '13px', fontWeight: '700',
                    background: activo ? '#1a1a2e' : 'white', color: activo ? 'white' : '#444',
                    border: activo ? '1px solid #1a1a2e' : '1px solid #ddd', cursor: 'pointer', whiteSpace: 'nowrap',
                  }}>{m.label}</button>
                )
              })}
            </div>

            {/* Un solo método */}
            {!pagoDividido && metodoPago === 'efectivo' && (
              <div style={{ marginBottom: '10px' }}>
                <label style={{ fontSize: '12px', color: '#888', fontWeight: '600' }}>RECIBE <span style={{ fontWeight: 400 }}>(Tab para capturar · vacío = monto exacto)</span></label>
                <input type="number" data-enter-cobro="1" placeholder={`Exacto ${total.toFixed(2)}`} value={montoPago}
                  onChange={e => setMontoPago(e.target.value)} onFocus={e => e.target.select()} onWheel={e => e.target.blur()}
                  style={{ width: '100%', padding: '12px', borderRadius: '8px', border: '1px solid #ddd', fontSize: '20px', textAlign: 'right', boxSizing: 'border-box', marginTop: '4px' }} />
                {cambio > 0 && (
                  <div style={{ background: '#f0fdf4', borderRadius: '8px', padding: '10px 14px', display: 'flex', justifyContent: 'space-between', marginTop: '8px' }}>
                    <span style={{ fontSize: '15px', color: '#1D9E75', fontWeight: '700' }}>Cambio</span>
                    <span style={{ fontSize: '26px', color: '#1D9E75', fontWeight: '800' }}>{fmt(cambio)}</span>
                  </div>
                )}
                {faltaEfectivo && (
                  <div style={{ background: '#fef2f2', borderRadius: '8px', padding: '10px 14px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '8px' }}>
                    <span style={{ fontSize: '15px', color: '#b91c1c', fontWeight: '700' }}>Falta {fmt(total - Number(montoPago))}</span>
                    <button onClick={activarMixto} style={{ padding: '8px 12px', borderRadius: '8px', border: 'none', background: '#534AB7', color: 'white', fontWeight: '700', fontSize: '13px', cursor: 'pointer' }}>¿Pago mixto?</button>
                  </div>
                )}
              </div>
            )}
            {!pagoDividido && metodoPago !== 'efectivo' && (
              <p style={{ margin: '0 0 10px', fontSize: '14px', color: '#444' }}>
                Se cobra <b>{fmt(total)}</b> con <b>{(METODOS_TICKET[metodoPago] || metodoPago).replace(/^\S+\s/, '')}</b>.
                {metodoPago === 'saldo_a_favor' && cliente && (
                  <span style={{ color: Number(total) > Number(cliente.saldo_a_favor) ? '#e53e3e' : '#1D9E75' }}>
                    {' '}Disponible: {fmt(cliente.saldo_a_favor)}{Number(total) > Number(cliente.saldo_a_favor) && ' ⚠️ El total excede el saldo disponible'}
                  </span>
                )}
                {metodoPago === 'credito' && !cliente && <span style={{ color: '#e53e3e' }}> Falta elegir el cliente (abajo).</span>}
              </p>
            )}

            {/* Pago mixto */}
            {pagoDividido && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginBottom: '10px' }}>
                {mixto.calc.map((l, idx) => {
                  const usados = mixto.calc.filter(x => x.id !== l.id).map(x => x.metodo)
                  const opciones = METODOS_MIXTO.filter(m => m.id === l.metodo || !usados.includes(m.id))
                  return (
                    <div key={l.id} style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                      <select value={l.metodo} onChange={e => setPagosSplit(prev => prev.map(x => x.id === l.id ? { ...x, metodo: e.target.value } : x))}
                        style={{ padding: '10px 8px', borderRadius: '8px', border: '1px solid #ddd', fontSize: '14px', fontWeight: '600', flex: '0 0 150px' }}>
                        {opciones.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}
                      </select>
                      <input id={`mixto-${idx}`} type="number" data-enter-cobro="1" value={l.valor}
                        placeholder={l.metodo === 'efectivo' ? 'Recibe' : 'Monto'}
                        onChange={e => setPagosSplit(prev => prev.map(x => x.id === l.id ? { ...x, valor: e.target.value } : x))}
                        onFocus={e => e.target.select()} onWheel={e => e.target.blur()}
                        style={{ flex: 1, padding: '10px', borderRadius: '8px', border: l.auto ? '1px dashed #bbb' : '2px solid #534AB7', fontSize: '18px', textAlign: 'right', minWidth: 0 }} />
                      <div style={{ flex: '0 0 130px', textAlign: 'right', fontSize: '13px', color: l.auto ? '#888' : '#333' }}>
                        {l.auto ? (l.monto > 0 ? <>auto <b style={{ color: '#1a1a2e', fontSize: '16px' }}>{fmt(l.monto)}</b></> : '—')
                               : (l.metodo === 'efectivo' ? <>aplica <b style={{ color: '#1a1a2e', fontSize: '16px' }}>{fmt(l.monto)}</b></> : '')}
                      </div>
                      {mixto.calc.length > 2 && (
                        <button tabIndex={-1} onClick={() => setPagosSplit(prev => prev.filter(x => x.id !== l.id))}
                          style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#e53e3e', fontSize: '18px' }}>✕</button>
                      )}
                    </div>
                  )
                })}
                {METODOS_MIXTO.some(m => !mixto.calc.some(l => l.metodo === m.id)) && (
                  <button tabIndex={-1} onClick={agregarMetodoMixto}
                    style={{ padding: '7px', borderRadius: '8px', border: '1px dashed #ccc', background: 'white', color: '#777', fontSize: '13px', cursor: 'pointer' }}>+ otro método</button>
                )}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 14px', borderRadius: '8px',
                  background: Math.abs(faltaCubrir) <= 0.009 ? '#f0fdf4' : '#fef3c7' }}>
                  <span style={{ fontSize: '14px', fontWeight: '700', color: Math.abs(faltaCubrir) <= 0.009 ? '#1D9E75' : '#BA7517' }}>
                    {Math.abs(faltaCubrir) <= 0.009 ? '✓ Cubierto completo' : faltaCubrir > 0 ? 'Falta cubrir' : 'Sobran'}
                  </span>
                  {Math.abs(faltaCubrir) > 0.009 && <span style={{ fontSize: '18px', fontWeight: '800', color: '#BA7517' }}>{fmt(Math.abs(faltaCubrir))}</span>}
                </div>
                {mixto.cambio > 0 && Math.abs(faltaCubrir) <= 0.009 && (
                  <div style={{ background: '#f0fdf4', borderRadius: '8px', padding: '10px 14px', display: 'flex', justifyContent: 'space-between' }}>
                    <span style={{ fontSize: '15px', color: '#1D9E75', fontWeight: '700' }}>Cambio</span>
                    <span style={{ fontSize: '26px', color: '#1D9E75', fontWeight: '800' }}>{fmt(mixto.cambio)}</span>
                  </div>
                )}
              </div>
            )}

            {/* Datos de envío y cliente */}
            <button tabIndex={-1} onClick={() => setVerDatos(v => !v)} style={{
              width: '100%', padding: '10px 12px', borderRadius: '8px', border: '1px solid #ddd', background: verDatos ? '#f3f4f6' : 'white',
              fontSize: '13px', fontWeight: '700', color: '#444', cursor: 'pointer', textAlign: 'left', marginBottom: '8px',
            }}>
              📦 Datos de envío y cliente {verDatos ? '▲' : '▼'}
              {(contacto || cliente) && <span style={{ fontWeight: 500, color: '#534AB7' }}> · {[contacto && `Entrega: ${contacto.nombre}`, cliente && `Cliente: ${cliente.nombre}`].filter(Boolean).join(' · ')}</span>}
            </button>
            {verDatos && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginBottom: '10px' }}>
        {/* Contacto entrega */}
        <div style={{ background: 'white', borderRadius: '10px', border: '1px solid #e0e0e0', padding: '1rem' }}>
          <p style={{ margin: '0 0 8px', fontSize: '12px', color: '#888', fontWeight: '600' }}>ENTREGA (OPCIONAL)</p>
          {contacto ? (
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
              <div>
                <p style={{ margin: 0, fontSize: '15px', fontWeight: '700' }}>{contacto.nombre}</p>
                <p style={{ margin: '2px 0 0', fontSize: '14px', color: '#555' }}>{contacto.colonia} — {contacto.telefono}</p>
                {contacto.direccion && <p style={{ margin: '2px 0 0', fontSize: '13px', color: '#888', lineHeight: '1.4' }}>{contacto.direccion}</p>}
              </div>
              <button onClick={() => { setContacto(null); setBusqContacto(''); setCreandoContacto(false) }}
                style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#e53e3e', fontSize: '18px' }}>✕</button>
            </div>
          ) : (
            <div style={{ position: 'relative' }}>
              <input type="text" placeholder="Buscar contacto..." value={busqContacto}
                onChange={e => { setBusqContacto(e.target.value); setCreandoContacto(false) }}
                style={{ width: '100%', padding: '8px 10px', borderRadius: '6px', border: '1px solid #ddd', fontSize: '13px', boxSizing: 'border-box' }}
              />
              {contactos.length > 0 && (
                <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, background: 'white', border: '1px solid #e0e0e0', borderRadius: '8px', boxShadow: '0 4px 12px rgba(0,0,0,0.1)', zIndex: 100, marginTop: '4px' }}>
                  {contactos.map(c => (
                    <div key={c.id} onClick={() => { setContacto(c); setContactos([]); setBusqContacto('') }}
                      style={{ padding: '10px 1rem', cursor: 'pointer', borderBottom: '1px solid #f0f0f0' }}
                      onMouseEnter={e => e.currentTarget.style.background = '#f9f9f9'}
                      onMouseLeave={e => e.currentTarget.style.background = 'white'}
                    >
                      <p style={{ margin: 0, fontSize: '15px', fontWeight: '700' }}>{c.nombre}</p>
                      <p style={{ margin: '2px 0 0', fontSize: '14px', color: '#555' }}>{c.colonia} — {c.telefono}</p>
                      {c.direccion && <p style={{ margin: '2px 0 0', fontSize: '13px', color: '#888', lineHeight: '1.4' }}>{c.direccion}</p>}
                    </div>
                  ))}
                </div>
              )}
              {busqContacto.trim() && contactos.length === 0 && !creandoContacto && (
                <button onClick={abrirCrearContacto} style={{
                  marginTop: '8px', width: '100%', padding: '8px', borderRadius: '6px',
                  background: '#f0fdf4', color: '#1D9E75', border: '1px dashed #bbf7d0',
                  fontSize: '12px', fontWeight: '600', cursor: 'pointer'
                }}>+ Crear contacto "{busqContacto}"</button>
              )}
              {creandoContacto && (
                <div style={{ marginTop: '8px', padding: '10px', borderRadius: '8px', background: '#fafafa', border: '1px solid #e0e0e0' }}>
                  <input type="text" placeholder="Nombre *" value={nuevoContacto.nombre}
                    onChange={e => setNuevoContacto(prev => ({ ...prev, nombre: e.target.value }))}
                    autoFocus
                    style={{ width: '100%', padding: '6px 8px', borderRadius: '6px', border: '1px solid #ddd', fontSize: '13px', boxSizing: 'border-box', marginBottom: '6px' }}
                  />
                  <input type="text" placeholder="Teléfono" value={nuevoContacto.telefono}
                    onChange={e => setNuevoContacto(prev => ({ ...prev, telefono: e.target.value }))}
                    style={{ width: '100%', padding: '6px 8px', borderRadius: '6px', border: '1px solid #ddd', fontSize: '13px', boxSizing: 'border-box', marginBottom: '6px' }}
                  />
                  <input type="text" placeholder="Colonia" value={nuevoContacto.colonia}
                    onChange={e => setNuevoContacto(prev => ({ ...prev, colonia: e.target.value }))}
                    style={{ width: '100%', padding: '6px 8px', borderRadius: '6px', border: '1px solid #ddd', fontSize: '13px', boxSizing: 'border-box', marginBottom: '6px' }}
                  />
                  <textarea placeholder="Dirección (calle, número, referencias...)" value={nuevoContacto.direccion}
                    onChange={e => setNuevoContacto(prev => ({ ...prev, direccion: e.target.value }))}
                    rows={3}
                    style={{ width: '100%', padding: '6px 8px', borderRadius: '6px', border: '1px solid #ddd', fontSize: '13px', boxSizing: 'border-box', marginBottom: '8px', resize: 'vertical', fontFamily: 'inherit' }}
                  />
                  <div style={{ display: 'flex', gap: '8px' }}>
                    <button onClick={crearContactoRapido} disabled={!nuevoContacto.nombre.trim() || guardandoContacto} style={{
                      flex: 1, padding: '8px', borderRadius: '6px', border: 'none', fontSize: '13px', fontWeight: '600',
                      background: nuevoContacto.nombre.trim() ? '#1D9E75' : '#e0e0e0',
                      color: nuevoContacto.nombre.trim() ? 'white' : '#aaa',
                      cursor: nuevoContacto.nombre.trim() ? 'pointer' : 'not-allowed'
                    }}>{guardandoContacto ? 'Guardando...' : '💾 Guardar y usar'}</button>
                    <button onClick={() => setCreandoContacto(false)} style={{
                      padding: '8px 14px', borderRadius: '6px', border: '1px solid #ddd', background: 'white', fontSize: '13px', cursor: 'pointer'
                    }}>Cancelar</button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Cliente (facturación / crédito) */}
        <div style={{ background: 'white', borderRadius: '10px', border: '1px solid #e0e0e0', padding: '1rem' }}>
          <p style={{ margin: '0 0 8px', fontSize: '12px', color: '#888', fontWeight: '600' }}>CLIENTE (FACTURACIÓN / CRÉDITO)</p>
          {cliente ? (
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div>
                  <p style={{ margin: 0, fontSize: '13px', fontWeight: '600' }}>{cliente.nombre}</p>
                  <p style={{ margin: 0, fontSize: '12px', color: '#888' }}>{cliente.rfc || 'Sin RFC'} — {cliente.telefono || 'Sin teléfono'}</p>
                </div>
                <button onClick={() => { setCliente(null); setBusqCliente('') }}
                  style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#e53e3e', fontSize: '18px' }}>✕</button>
              </div>
              {Number(cliente.credito_limite) > 0 && (
                <p style={{ margin: '6px 0 0', fontSize: '12px', color: excedeCredito ? '#e53e3e' : '#888' }}>
                  Saldo: {fmt(cliente.saldo)} / Límite: {fmt(cliente.credito_limite)}
                  {excedeCredito && ' ⚠️ Esta venta excede el límite de crédito'}
                </p>
              )}
              {Number(cliente.saldo_a_favor) > 0 && (
                <p style={{ margin: '4px 0 0', fontSize: '12px', color: '#1D9E75', fontWeight: '600' }}>
                  💰 Saldo a favor disponible: {fmt(cliente.saldo_a_favor)}
                </p>
              )}
            </div>
          ) : (
            <div style={{ position: 'relative' }}>
              <input type="text" placeholder="Buscar cliente por nombre..." value={busqCliente}
                onChange={e => setBusqCliente(e.target.value)}
                style={{ width: '100%', padding: '8px 10px', borderRadius: '6px', border: '1px solid #ddd', fontSize: '13px', boxSizing: 'border-box' }}
              />
              {clientesResultados.length > 0 && (
                <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, background: 'white', border: '1px solid #e0e0e0', borderRadius: '8px', boxShadow: '0 4px 12px rgba(0,0,0,0.1)', zIndex: 100, marginTop: '4px' }}>
                  {clientesResultados.map(c => (
                    <div key={c.id} onClick={() => { setCliente(c); setClientesResultados([]); setBusqCliente('') }}
                      style={{ padding: '8px 1rem', cursor: 'pointer', borderBottom: '1px solid #f0f0f0' }}
                      onMouseEnter={e => e.currentTarget.style.background = '#f9f9f9'}
                      onMouseLeave={e => e.currentTarget.style.background = 'white'}
                    >
                      <p style={{ margin: 0, fontSize: '13px', fontWeight: '600' }}>{c.nombre}</p>
                      <p style={{ margin: 0, fontSize: '11px', color: '#888' }}>{c.rfc || 'Sin RFC'} — Saldo: {fmt(c.saldo)}</p>
                    </div>
                  ))}
                </div>
              )}
              {(pagoDividido ? splitUsaCredito : metodoPago === 'credito') && (
                <p style={{ margin: '6px 0 0', fontSize: '12px', color: '#e53e3e' }}>Requerido para ventas a crédito.</p>
              )}
            </div>
          )}
        </div>
              </div>
            )}

            {error && (
              <p style={{ color: '#e53e3e', fontSize: '13px', margin: '0 0 10px', padding: '8px 12px', background: '#fef2f2', borderRadius: '8px' }}>{error}</p>
            )}

            <div style={{ display: 'flex', gap: '10px' }}>
              <button onClick={cerrarCobro} tabIndex={-1} style={{ padding: '14px 18px', borderRadius: '10px', border: '1px solid #ddd', background: 'white', fontSize: '14px', fontWeight: '600', color: '#555', cursor: 'pointer' }}>Volver (Esc)</button>
              <button onClick={procesarVenta} disabled={bloqueado} style={{
                flex: 1, padding: '14px', borderRadius: '10px', fontSize: '18px', fontWeight: '800', border: 'none',
                background: !bloqueado ? '#f97316' : '#e0e0e0', color: !bloqueado ? 'white' : '#aaa',
                cursor: !bloqueado ? 'pointer' : 'not-allowed',
              }}>{procesando ? '⏳ Procesando...' : `✓ Confirmar venta ${fmt(total)} (Enter)`}</button>
            </div>
          </div>
        </div>
      )}

    </div>
  )
}

function TicketVenta({ venta, onNueva }) {
  const { sucursales } = useSesion()
  const datosTicket = () => ({
    sucursalLinea: sucursales.find(s => s.id === getSucursalId())?.nombre || '',
    folio: venta.folio,
    fecha: new Date().toLocaleString('es-MX'),
    cliente: venta.cliente ? { nombre: venta.cliente.nombre, rfc: venta.cliente.rfc } : null,
    contacto: venta.contacto ? { nombre: venta.contacto.nombre, telefono: venta.contacto.telefono, direccion: venta.contacto.direccion } : null,
    items: venta.items.map(item => {
      const precioFinal = Math.round(item.precio * (1 - item.descuento / 100) * 100) / 100
      const totalItem = Math.round(precioFinal * item.cantidad * 100) / 100
      return { nombre: item.nombre, cantidad: item.cantidad, precioUnitario: precioFinal, subtotal: totalItem }
    }),
    descuentoTotal: venta.descuentoTotal || 0,
    recargoTotal: venta.recargoTotal || 0,
    total: venta.total,
    pagos: venta.pagos || [],
    cambio: venta.cambio || 0,
  })

  const yaImprimio = useRef(false)
  useEffect(() => {
    if (yaImprimio.current) return
    yaImprimio.current = true
    imprimirTicket(datosTicket(), { silencioso: true })
  }, [])

  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', minHeight: '60vh', gap: '0.75rem' }}>
      <div style={{ fontSize: '48px' }}>✅</div>
      <h2 style={{ margin: 0, color: '#1a1a2e' }}>Venta registrada</h2>
      <p style={{ margin: 0, fontSize: '16px', color: '#555' }}>Folio: <strong>{venta.folio}</strong></p>
      <p style={{ margin: 0, fontSize: '28px', fontWeight: '700', color: '#f97316' }}>{fmt(venta.total)}</p>
      {venta.cambio > 0 && (
        <p style={{ margin: 0, fontSize: '15px', color: '#1D9E75', fontWeight: '600' }}>Cambio: {fmt(venta.cambio)}</p>
      )}
      <div style={{ display: 'flex', gap: '10px', marginTop: '1rem' }}>
        <button onClick={onNueva} style={{ padding: '12px 24px', background: '#f97316', color: 'white', border: 'none', borderRadius: '8px', fontSize: '15px', fontWeight: '600', cursor: 'pointer' }}>
          ➕ Nueva venta
        </button>
        <button onClick={() => imprimirTicket(datosTicket())} style={{ padding: '12px 24px', background: 'white', color: '#333', border: '1px solid #ddd', borderRadius: '8px', fontSize: '15px', cursor: 'pointer' }}>
          🖨️ Reimprimir
        </button>
      </div>
    </div>
  )
}

const th = { padding: '8px 1rem', textAlign: 'left', fontSize: '12px', color: '#888', fontWeight: '600' }
const td = { padding: '8px 1rem', fontSize: '13px', color: '#333' }
