import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, describe, expect, it } from "vitest";
import Comparison from "../PresentationPriceComparison";
import type { PriceListItem, Product } from "@/types/database";
const product = {id:"p",code:"X100",description:"Tornillo",current_price:900,currency:"ARS"} as Product;
const item = {id:"i",supplier_code:"S",parsed_price:10000,parse_error:null,supplier_currency:"ARS"} as PriceListItem;
let renderer: ReactTestRenderer;
afterEach(()=>act(()=>renderer?.unmount()));
function mount(p=product, i=item, supplierQuantity=1000, ownQuantity=100) {
 act(()=>{renderer=create(<Comparison product={p} item={i} supplierQuantity={supplierQuantity} ownQuantity={ownQuantity}/>);});
 return renderer.root.findAllByType("p").map(node=>node.children.map(c=>typeof c==="string"?c:typeof c==="object"?c.children.join(""):String(c)).join("")).join(" ");
}
describe("comparación de precios durante identificación",()=>{
 it("muestra precio anterior, nuevo, diferencia y porcentaje para mi presentación",()=>{
  const text=mount();expect(text).toContain("ARS 900,00");expect(text).toContain("ARS 1.000,00");expect(text).toContain("ARS 100,00");expect(text).toContain("+11,11%");
 });
 it("recalcula una baja al cambiar cantidades y muestra cero cuando no hay variación",()=>{
  expect(mount(product,item,1000,50)).toContain("-44,44%");
  act(()=>renderer.unmount());
  expect(mount({...product,current_price:1000})).toContain("0,00%");
 });
 it("no inventa un porcentaje si el precio anterior es cero",()=>{
  const text=mount({...product,current_price:0});expect(text).toContain("Sin precio anterior");expect(text).not.toContain("Infinity");
 });
 it("no muestra porcentajes para monedas distintas, precios inválidos ni cantidades pendientes",()=>{
  for(const [value,supplierQuantity,ownQuantity] of [[{...item,supplier_currency:"USD"},1000,100],[{...item,parsed_price:null},1000,100],[item,0,100]] as const){
   const text=mount(product,value,supplierQuantity,ownQuantity);expect(text).not.toContain("+11,11%");expect(text).not.toContain("NaN");act(()=>renderer.unmount());
  }
 });
});
