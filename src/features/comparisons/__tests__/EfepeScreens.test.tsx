import "fake-indexeddb/auto";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CatalogIdentificationReview from "../CatalogIdentificationReview";
import FamilyBatchReview from "../FamilyBatchReview";
import SupplierImport, { type ImportSubmission } from "@/components/SupplierImport";
import { buildSupplierPreview, persistSupplierImport } from "@/lib/supplierImport";
import { getDB, suppliersRepo, productsRepo, comparisonSessionsRepo, priceListItemsRepo, priceChangesRepo } from "@/lib/db";
import { runMatchingForPriceList } from "@/lib/runMatching";
import { decidePriceChanges } from "@/lib/reviewActions";
import { savePieceLinks } from "@/lib/pieceLinks";
import { applyComparisonSupplement } from "@/lib/comparisonSupplement";
import type { ComparisonSession, PriceListItem, Product, Supplier } from "@/types/database";
let renderer: ReactTestRenderer, supplier: Supplier;
const storage = new Map<string,string>();
const money = {numberFormat:"comma_decimal" as const,currencyChoices:{},askCurrency:true};
const map = {code:"Código",alternateCode:"Alternativo",description:"Descripción",price:"Precio",base:"Base",currency:"Moneda"};
const options = {mode:"quoted" as const,baseRules:{}};
const source = {Código:"65PF806",Alternativo:"",Descripción:"TORNILLO PARKER C/FIJAD 08 x 1/4 - 1000 / 20000",Precio:"10000",Base:"UN.01000",Moneda:"ARS"};
function parsed(rows: Record<string,unknown>[]) { return {headers:Object.keys(rows[0]),rows,headerRowIndex:0}; }
function text() {return JSON.stringify(renderer.toJSON());}
function button(name:string) {return renderer.root.findAllByType("button").find(b => b.children.join("") === name)!;}
function field(name:string) {return renderer.root.findByProps({"aria-label":name});}
async function click(name:string) {await act(async()=>{await button(name).props.onClick();});}
beforeEach(async()=>{
 const db=await getDB();for(const store of db.objectStoreNames)await db.clear(store);
 storage.clear();vi.stubGlobal("localStorage",{getItem:(k:string)=>storage.get(k)??null,setItem:(k:string,v:string)=>storage.set(k,v)});
 supplier=await suppliersRepo.create({name:"Efepe prueba",code:"E",email:"",phone:"",active:true,price_includes_vat:false,vat_rate:21,default_currency:"ARS",notes:""});
});
afterEach(()=>{act(()=>renderer?.unmount());vi.unstubAllGlobals();});
async function fixture(family=false) {
 const {records:products}=await productsRepo.bulkUpsertByCode(supplier.id,[1,100].map(q=>({
 code:family?(q===1?"TCR14000087":"TCR14000088"):"137FIJ0000P0006"+(q===100?"X100":""),
 description:family?"TORNILLO C/RED-FRE D 1/4 x 3/4 x"+(q===1?"U":"100")+"*":"PARKER 8x4.2x 1/4 CAB.FIJADORAx"+(q===1?" U":"100U")+"*",
 unit:q===1?"xU":"x100",brand:"",currency:"ARS" as const,current_price:9*q,active:true
 })));
 const rows=family?[{...source,Código:"5521308",Descripción:"TORNILLO C/REDONDA ZN 1/4 x 3/4 (cant.200)"},{...source,Código:"A021308/1",Descripción:"TORNILLO C/FRESADA ZN 1/4 x 3/4 (cant.200)"}]:[source,{...source,Código:"65PF832",Descripción:"TORNILLO PARKER C/FIJAD 08 x 1.1/4 - 500 / 6000"}];
 const preview=buildSupplierPreview(parsed(rows),map,money,options,"ARS");
 const listId=await persistSupplierImport(supplier.id,"prueba.csv",preview,map,money,options);
 const id=await runMatchingForPriceList(listId,supplier.id);
 return {products,session:(await comparisonSessionsRepo.get(id))!,items:await priceListItemsRepo.listByPriceList(listId)};
}
async function mountPiece(f: {products:Product[];session:ComparisonSession;items:PriceListItem[]}, refresh=vi.fn().mockResolvedValue(undefined)) {
 await act(async()=>{renderer=create(<CatalogIdentificationReview session={f.session} products={f.products} items={f.items} equivalences={[]} discontinued={[]} onRefresh={refresh} onClose={()=>{}}/>);});return refresh;
}
describe("pantallas de revisión Efepe",()=>{
 it("reúne las dos presentaciones, muestra diferencia de largo y sólo guarda después de confirmar cantidades",async()=>{
  const f=await fixture();const refresh=await mountPiece(f);
  act(()=>field("Buscar proveedor por código o descripción").props.onChange({target:{value:"65PF"}}));
  await click("Identificar artículo: 65PF832");
  expect(text()).toContain("Largo:");expect(text()).toContain("31.75");
  expect(button("Guardar vínculo y seguir").props.disabled).toBe(true);
  await click("Identificar artículo: 65PF806");
  expect(field("Cantidad propia 137FIJ0000P0006").props.value).toBe("1");
  expect(field("Cantidad propia 137FIJ0000P0006X100").props.value).toBe("100");
  await click("Confirmar cantidades");
  expect(button("Guardar vínculo y seguir").props.disabled).toBe(false);
  await act(async()=>{await renderer.root.findByType("form").props.onSubmit({preventDefault(){}});});
  expect(refresh).toHaveBeenCalledOnce();
  const changes=await priceChangesRepo.listBySession(f.session.id);
  expect(changes.map(c=>c.new_price).sort((a,b)=>a-b)).toEqual([10,1000]);
  expect(changes.every(c=>c.status==="pending")).toBe(true);
 });
 it("muestra el porcentaje por presentación y lo recalcula mientras edito cantidades",async()=>{
  const f=await fixture();await mountPiece(f);
  act(()=>field("Buscar proveedor por código o descripción").props.onChange({target:{value:"65PF806"}}));
  expect(renderer.root.findByProps({"aria-label":"Precio candidato 65PF806 para 137FIJ0000P0006"}).findByType("strong").children.join("")).toBe("+11,11%");
  await click("Identificar artículo: 65PF806");
  expect(renderer.root.findByProps({"aria-label":"Precio para mi presentación 137FIJ0000P0006X100"}).findAllByType("p").map(p=>p.children.join("")).join(" ")).toContain("+11,11%");
  act(()=>field("Cantidad propia 137FIJ0000P0006X100").props.onChange({target:{value:"50"}}));
  expect(renderer.root.findByProps({"aria-label":"Precio para mi presentación 137FIJ0000P0006X100"}).findAllByType("p").map(p=>p.children.join("")).join(" ")).toContain("-44,44%");
  expect(renderer.root.findByProps({"aria-label":"Precio para mi presentación 137FIJ0000P0006"}).findAllByType("p").map(p=>p.children.join("")).join(" ")).toContain("+11,11%");
 });
 it("confirma una diferencia con un clic sin exigir escribir un motivo y registra la excepción",async()=>{
  const f=await fixture();await mountPiece(f);
  act(()=>field("Buscar proveedor por código o descripción").props.onChange({target:{value:"65PF832"}}));
  await click("Identificar artículo: 65PF832");await click("Confirmar cantidades");
  expect(button("Guardar vínculo y seguir").props.disabled).toBe(true);
  const checkbox=renderer.root.findAllByType("input").find(i=>i.props.type==="checkbox")!;
  act(()=>checkbox.props.onChange({target:{checked:true}}));
  expect(field("Motivo de excepción manual").props.value).toBe("");
  expect(button("Guardar vínculo y seguir").props.disabled).toBe(false);
  await act(async()=>{await renderer.root.findByType("form").props.onSubmit({preventDefault(){}});});
  const saved=(await priceListItemsRepo.listByPriceList(f.session.price_list_id)).find(i=>i.supplier_code==="65PF832")!;
  expect(saved.measure_exception).toMatchObject({reason:"Diferencias de atributos confirmadas manualmente"});
  expect(saved.measure_exception?.differences.join()).toContain("Largo:");
  expect((await priceChangesRepo.listBySession(f.session.id)).every(c=>c.status==="pending")).toBe(true);
 });
 it("registra una excepción de medida explícita y conserva filtro y casos para después",async()=>{
  const f=await fixture();await mountPiece(f);
  act(()=>field("Buscar proveedor por código o descripción").props.onChange({target:{value:"65PF"}}));
  await click("Identificar artículo: 65PF832");await click("Confirmar cantidades");
  const exception=renderer.root.findAllByType("input").find(i=>i.props.type==="checkbox")!;
  act(()=>exception.props.onChange({target:{checked:true}}));
  act(()=>field("Motivo de excepción manual").props.onChange({target:{value:"Medida especial confirmada con el proveedor"}}));
  expect(button("Guardar vínculo y seguir").props.disabled).toBe(false);
  await act(async()=>{await renderer.root.findByType("form").props.onSubmit({preventDefault(){}});});
  const wrong=(await priceListItemsRepo.listByPriceList(f.session.price_list_id)).find(i=>i.supplier_code==="65PF832")!;
  expect(wrong.measure_exception?.differences.join()).toContain("Largo:");
  await click("Dejar para después y seguir");
  act(()=>renderer.unmount());await mountPiece(f);
  act(()=>field("Estado de las piezas").props.onChange({target:{value:"deferred"}}));
  expect(field("Buscar proveedor por código o descripción").props.value).toBe("65PF");
 });
 it("la grilla de familia muestra fresada incompatible y guarda ambos códigos sin aprobarlos",async()=>{
  const f=await fixture(true),refresh=vi.fn().mockResolvedValue(undefined);
  await act(async()=>{renderer=create(<FamilyBatchReview supplier={supplier} session={f.session} products={f.products} items={f.items} onSaved={refresh} onIndividual={()=>{}}/>);});
  act(()=>field("Texto de mi familia").props.onChange({target:{value:"C/RED-FRE"}}));
  act(()=>field("Texto de familia del proveedor").props.onChange({target:{value:"C/REDONDA ZN"}}));
  expect(text()).toContain("Cabeza:");expect(text()).toContain("A021308/1");
  const select=field("Seleccionar TCR14000087");
  act(()=>select.props.onChange({target:{checked:true}}));
  await click("Guardar vínculos y cantidades del lote");
  expect((await suppliersRepo.get(supplier.id))?.family_equivalences).toHaveLength(1);
  expect((await priceChangesRepo.listBySession(f.session.id)).map(c=>c.status)).toEqual(["pending","pending"]);
 });
 it("la vista previa normal permite un respaldo y el mismo complemento dos veces conserva aprobados ajenos",async()=>{
  const f=await fixture();const parker=f.items.find(i=>i.supplier_code==="65PF806")!;
  await savePieceLinks(f.session,[{itemId:parker.id,conversions:f.products.map(p=>({product_id:p.id,supplier_quantity:1000,own_quantity:p.unit==="xU"?1:100}))}]);
  await decidePriceChanges((await priceChangesRepo.listBySession(f.session.id)).map(c=>c.id),"approved");
  const before=await priceChangesRepo.listBySession(f.session.id);
  let submission: ImportSubmission | undefined;
  const onApply=async(input:ImportSubmission)=>{submission=input;await applyComparisonSupplement(f.session,input.fileName,input.rows);};
  async function mount() {
    await act(async()=>{renderer=create(<SupplierImport supplier={supplier} existing={await priceListItemsRepo.listByPriceList(f.session.price_list_id)} changes={before} onApply={onApply} actionLabel="Aplicar complemento"/>);});
    const csv="Código;Alternativo;Descripción;Precio;Base;Moneda\\n;118.196.1004;GANCHO P/TECHO J 90 MM (cant.100);398,37;Unidades;ARS".replace("\\n","\n");
    await act(async()=>{await renderer.root.findByProps({type:"file"}).props.onChange({target:{files:[new File([csv],"complemento.csv",{type:"text/csv"})]}});});
    act(()=>field("Código alternativo (si falta el principal)").props.onChange({target:{value:"Alternativo"}}));
    expect(text()).toContain("118.196.1004");expect(text()).toContain("Respaldo");
  }
  await mount();await click("Aplicar complemento");expect(submission).toBeDefined();
  act(()=>renderer.unmount());await mount();expect(text()).toContain("idénticas");
  await click("Aplicar complemento");
  expect((await priceListItemsRepo.listByPriceList(f.session.price_list_id)).filter(i=>i.supplier_code==="118.196.1004")).toHaveLength(1);
  expect(await priceChangesRepo.listBySession(f.session.id)).toEqual(before);
 });
});
